-- OMR input statistics v1. Installed only for explicitly selected schemas.
-- Never persist the composition, text, key events or individual timestamps.
local M = {}
local minutes, row_size = 1440, 128
local header = "OMR1\n"
local offset = #header + 16 -- last minute, zero-padded, plus LF
local valid_choice = { phrase = true, user_phrase = true, sentence = true, table = true }

local function is_han(cp)
  return (cp >= 0x3400 and cp <= 0x4DBF) or (cp >= 0x4E00 and cp <= 0x9FFF)
      or (cp >= 0xF900 and cp <= 0xFAFF) or (cp >= 0x20000 and cp <= 0x2EE5F)
      or (cp >= 0x2F800 and cp <= 0x2FA1F) or (cp >= 0x30000 and cp <= 0x3347F)
      or cp == 0x3007
end

local function measure(ctx)
  local text = ctx:get_commit_text()
  if not text or #text == 0 then return end
  local n, han, letters, digits = 0, 0, 0, 0
  for _, cp in utf8.codes(text) do
    n = n + 1
    if is_han(cp) then han = han + 1
    elseif (cp >= 65 and cp <= 90) or (cp >= 97 and cp <= 122) then letters = letters + 1
    elseif cp >= 48 and cp <= 57 then digits = digits + 1 end
  end
  -- Characters, Han, ASCII letters, digits, four length bins, eligible choices, first choices.
  local delta = {n, han, letters, digits, 0, 0, 0, 0, 0, 0}
  delta[n <= 2 and n + 4 or (n <= 4 and 7 or 8)] = 1
  local comp = ctx.composition
  if han > 0 and comp:toSegmentation().size == 1 then
    local seg = comp:back()
    local cand = seg:get_selected_candidate()
    if cand and valid_choice[cand:get_genuine().type] then
      delta[9], delta[10] = 1, seg.selected_index == 0 and 1 or 0
    end
  end
  return delta
end

-- Fixed-size ring shared by sessions. Rows are ASCII counters, not an event log.
local function position(minute)
  return offset + (minute % minutes) * row_size
end

local function update(file, minute, delta)
  if file:read(#header) ~= header then return end
  local last = tonumber(file:read(16))
  if not last then return end
  if last > 0 and minute < last and last - minute <= 5 then
    -- Ignore minor NTP backward adjustments instead of wiping 24h counters.
    return
  end
  if last > 0 and (minute < last or minute > last + 1) then
    -- Expire skipped slots as well, including across midnight or a major clock reset.
    local gap = minute < last and minutes or math.min(minute - last - 1, minutes)
    local first = math.min(gap, minutes - (last + 1) % minutes)
    assert(file:seek("set", position(last + 1)))
    assert(file:write(string.rep("\0", first * row_size)))
    if gap > first then
      assert(file:seek("set", offset))
      assert(file:write(string.rep("\0", (gap - first) * row_size)))
    end
  end
  if last == minute then
    assert(file:seek("set", position(minute)))
    local row = file:read(row_size)
    if row then
      local values = {}
      for value in row:gmatch("%d+") do values[#values + 1] = tonumber(value) end
      if #values == #delta + 1 and values[1] == minute then
        for i = 1, #delta do delta[i] = delta[i] + values[i+1] end
      end
    end
  end
  local line = tostring(minute) .. " " .. table.concat(delta, " ")
  if #line >= row_size then return end
  if minute ~= last then
    assert(file:seek("set", #header))
    assert(file:write(string.format("%015d\n", minute)))
  end
  assert(file:seek("set", position(minute)))
  assert(file:write(line, string.rep(" ", row_size - #line - 1), "\n"))
end

local function record(ctx, dir, id, path)
  -- Check before reading the commit. A missing switch or data file disables collection.
  local switch = io.open(dir .. "/control", "rb")
  if not switch then return end
  local active = switch:read(12) == "OMR1:active\n"
  local ids = active and switch:read(16384)
  switch:close()
  if not ids or not ("\n" .. ids):find("\n" .. id .. "\n", 1, true) then return end
  local delta = measure(ctx)
  if not delta then return end
  local file = io.open(path, "r+b")
  if not file then return end
  pcall(update, file, math.floor(os.time() / 60), delta)
  file:close()
end

function M.init(env)
  if not (utf8 and utf8.codes and io and io.open and os and os.time) then return end
  local id = env.engine.schema.schema_id
  if not id:match("^[a-zA-Z0-9_%-]+$") then return end
  local dir = rime_api.get_user_data_dir():gsub("[/\\]+$", "") .. ".omr-stats"
  local path = dir .. "/stats-" .. id .. ".bin"
  env.connection = env.engine.context.commit_notifier:connect(function(ctx)
    -- I/O failures must not interfere with the input method.
    pcall(record, ctx, dir, id, path)
  end)
end

function M.fini(env)
  if env.connection then
    env.connection:disconnect()
    env.connection = nil
  end
end

function M.func() return 2 end -- kNoop
return M
