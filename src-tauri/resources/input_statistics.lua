-- OMR input statistics v2. Installed only for explicitly selected schemas.
-- Never persist the composition, text, key events or individual timestamps.
local M = {}
local minutes, row_size = 1440, 128
local days_cap, daily_row_size = 365, 192
local header = "OMR1\n"
local offset = #header + 16 -- last slot key, zero-padded, plus LF
local valid_choice = { phrase = true, user_phrase = true, sentence = true, table = true }

local function is_han(cp)
  return (cp >= 0x3400 and cp <= 0x4DBF) or (cp >= 0x4E00 and cp <= 0x9FFF)
      or (cp >= 0xF900 and cp <= 0xFAFF) or (cp >= 0x20000 and cp <= 0x2EE5F)
      or (cp >= 0x2F800 and cp <= 0x2FA1F) or (cp >= 0x30000 and cp <= 0x3347F)
      or cp == 0x3007
end

local function is_cjk_punct(cp)
  return (cp >= 0x3001 and cp <= 0x303F)
      or (cp >= 0xFF01 and cp <= 0xFF0F) or (cp >= 0xFF1A and cp <= 0xFF20)
      or (cp >= 0xFF3B and cp <= 0xFF40) or (cp >= 0xFF5B and cp <= 0xFF65)
      or (cp >= 0x2018 and cp <= 0x201F) or cp == 0x2014 or cp == 0x2026
      or (cp >= 0xFE10 and cp <= 0xFE1F) or (cp >= 0xFE30 and cp <= 0xFE4F)
end

local function is_ascii_punct(cp)
  return (cp >= 33 and cp <= 47) or (cp >= 58 and cp <= 64)
      or (cp >= 91 and cp <= 96) or (cp >= 123 and cp <= 126)
end

local function is_emoji(cp)
  return (cp >= 0x1F300 and cp <= 0x1FAFF) or (cp >= 0x2600 and cp <= 0x27BF)
      or (cp >= 0x1F1E6 and cp <= 0x1F1FF)
end

local function local_day_and_period(ts)
  local d = os.date and os.date("*t", ts) or nil
  if not d then
    return math.floor(ts / 86400), math.floor((ts % 86400) / 21600) + 1
  end
  local y = d.year - (d.month <= 2 and 1 or 0)
  local era = math.floor(y / 400)
  local yoe = y - era * 400
  local m = d.month + (d.month > 2 and -3 or 9)
  local doy = math.floor((153 * m + 2) / 5) + d.day - 1
  local doe = yoe * 365 + math.floor(yoe / 4) - math.floor(yoe / 100) + doy
  local day_index = era * 146097 + doe - 719468
  local period = math.floor((d.hour or 0) / 6) + 1
  if period < 1 then period = 1 elseif period > 4 then period = 4 end
  return day_index, period
end

local function measure(ctx)
  local text = ctx:get_commit_text()
  if not text or #text == 0 then return end
  local n, han, letters, digits, cjk_p, ascii_p, emoji = 0, 0, 0, 0, 0, 0, 0
  for _, cp in utf8.codes(text) do
    n = n + 1
    if is_han(cp) then han = han + 1
    elseif (cp >= 65 and cp <= 90) or (cp >= 97 and cp <= 122) then letters = letters + 1
    elseif cp >= 48 and cp <= 57 then digits = digits + 1
    elseif is_cjk_punct(cp) then cjk_p = cjk_p + 1
    elseif is_ascii_punct(cp) then ascii_p = ascii_p + 1
    elseif is_emoji(cp) then emoji = emoji + 1 end
  end
  -- 1:chars 2:han 3:letters 4:digits 5..8:lengths 9:choices 10:first
  -- 11:rank23 12:rank45 13:rankPage 14:srcPhrase 15:srcUser 16:srcSentence
  -- 17:cjkPunct 18:asciiPunct 19:emoji 20:maxLen
  local delta = {
    n, han, letters, digits, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, cjk_p, ascii_p, emoji, n
  }
  delta[n <= 2 and n + 4 or (n <= 4 and 7 or 8)] = 1
  local comp = ctx.composition
  if han > 0 and comp:toSegmentation().size == 1 then
    local seg = comp:back()
    local cand = seg:get_selected_candidate()
    if cand then
      local kind = cand:get_genuine().type
      if valid_choice[kind] then
        delta[9] = 1
        local idx = seg.selected_index or 0
        if idx == 0 then delta[10] = 1
        elseif idx <= 2 then delta[11] = 1
        elseif idx <= 4 then delta[12] = 1
        else delta[13] = 1 end
        if kind == "user_phrase" then delta[15] = 1
        elseif kind == "sentence" then delta[16] = 1
        else delta[14] = 1 end
      end
    end
  end
  return delta
end

-- Fixed-size ring shared by sessions. Rows are ASCII counters, not an event log.
local function position(key, cap, size)
  return offset + (key % cap) * size
end

local function clear_gap(file, last, key, cap, size)
  local gap = key < last and cap or math.min(key - last - 1, cap)
  local first = math.min(gap, cap - (last + 1) % cap)
  assert(file:seek("set", position(last + 1, cap, size)))
  assert(file:write(string.rep("\0", first * size)))
  if gap > first then
    assert(file:seek("set", offset))
    assert(file:write(string.rep("\0", (gap - first) * size)))
  end
end

-- Read both headers strictly. A failed read or a missing file must never
-- create a new counter, truncate an existing file or advance the other ring.
local function read_last(file)
  if file:read(#header) ~= header then return end
  local line = file:read(16)
  if line and #line == 16 and line:match("^%d+\n$") then return tonumber(line) end
end

local function read_row(file, key, cap, size)
  assert(file:seek("set", position(key, cap, size)))
  local row = file:read(size)
  if not row or #row ~= size or row:sub(-1) ~= "\n" then return end
  local values = {}
  for value in row:gmatch("%d+") do values[#values + 1] = tonumber(value) end
  if values[1] == key then return values end
end

local function write_row(file, key, last, cap, size, values)
  local line = tostring(key) .. " " .. table.concat(values, " ")
  if #line >= size then return false end
  if last > 0 and (key < last or key > last + 1) then
    clear_gap(file, last, key, cap, size)
  end
  assert(file:seek("set", position(key, cap, size)))
  assert(file:write(line, string.rep(" ", size - #line - 1), "\n"))
  if key ~= last then
    assert(file:seek("set", #header))
    assert(file:write(string.format("%015d\n", key)))
  end
  return true
end

local function merge_counts(delta, previous)
  local merged = {}
  for i = 1, 19 do merged[i] = delta[i] + (previous[i + 1] or 0) end
  merged[20] = math.max(delta[20], previous[21] or 0)
  return merged
end

local function update_minute(file, minute, delta)
  local last = read_last(file)
  if not last then return end
  -- Ignore minor NTP backward adjustments instead of wiping 24h counters.
  if minute < last and last - minute <= 5 then return end
  local merged = delta
  if last == minute then
    local previous = read_row(file, minute, minutes, row_size)
    if previous and (#previous == 11 or #previous == 21) then
      merged = merge_counts(delta, previous)
    end
  end
  if write_row(file, minute, last, minutes, row_size, merged) then
    return merged, minute ~= last
  end
end

local function update_daily(file, day_index, period, delta, minute, is_new_minute)
  local last = read_last(file)
  if not last or day_index < last then return end
  local previous = last == day_index and read_row(file, day_index, days_cap, daily_row_size)
  -- On first deployment in a v1 minute, seed the day with the whole minute.
  -- Later commits add only the increment, keeping the peak and total consistent.
  local merged
  if previous and #previous == 27 then
    merged = merge_counts(delta, previous)
    merged[21] = previous[22] + (is_new_minute and 1 or 0)
    merged[22] = math.max(previous[23], minute[1])
    for p = 1, 4 do merged[22 + p] = previous[23 + p] end
    merged[22 + period] = merged[22 + period] + delta[1]
  else
    merged = minute
    merged[21], merged[22] = 1, minute[1]
    merged[23], merged[24], merged[25], merged[26] = 0, 0, 0, 0
    merged[22 + period] = minute[1]
  end
  write_row(file, day_index, last, days_cap, daily_row_size, merged)
end

local function record(ctx, dir, id, path, daily_path)
  -- Check before reading the commit. A missing switch or data file disables collection.
  local switch = io.open(dir .. "/control", "rb")
  if not switch then return end
  local active = switch:read(12) == "OMR1:active\n"
  local ids = active and switch:read(16384)
  switch:close()
  if not ids or not ("\n" .. ids):find("\n" .. id .. "\n", 1, true) then return end
  local delta = measure(ctx)
  if not delta then return end
  local now = os.time()
  local file = io.open(path, "r+b")
  if not file then return end
  local ok, minute, is_new = pcall(update_minute, file, math.floor(now / 60), delta)
  if not file:close() or not ok or not minute then return end
  local day_index, period = local_day_and_period(now)
  local daily = io.open(daily_path, "r+b")
  if not daily then return end
  pcall(update_daily, daily, day_index, period, delta, minute, is_new)
  daily:close()
end

function M.init(env)
  if not (utf8 and utf8.codes and io and io.open and os and os.time) then return end
  local id = env.engine.schema.schema_id
  if not id:match("^[a-zA-Z0-9_%-]+$") then return end
  local dir = rime_api.get_user_data_dir():gsub("[/\\]+$", "") .. ".omr-stats"
  local path = dir .. "/stats-" .. id .. ".bin"
  local daily_path = dir .. "/daily-" .. id .. ".bin"
  env.connection = env.engine.context.commit_notifier:connect(function(ctx)
    -- I/O failures must not interfere with the input method.
    pcall(record, ctx, dir, id, path, daily_path)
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
