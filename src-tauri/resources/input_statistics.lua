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

local function update_minute(file, minute, delta)
  if file:read(#header) ~= header then return false, delta[1] end
  local last = tonumber(file:read(16))
  if not last then return false, delta[1] end
  if last > 0 and minute < last and last - minute <= 5 then
    -- Ignore minor NTP backward adjustments instead of wiping 24h counters.
    return false, 0, true
  end
  if last > 0 and (minute < last or minute > last + 1) then
    clear_gap(file, last, minute, minutes, row_size)
  end
  local merged = {}
  for i = 1, #delta do merged[i] = delta[i] end
  local is_new_minute = (last ~= minute)
  if not is_new_minute then
    assert(file:seek("set", position(minute, minutes, row_size)))
    local row = file:read(row_size)
    if row then
      local values = {}
      for value in row:gmatch("%d+") do values[#values + 1] = tonumber(value) end
      if (#values == 11 or #values == 21) and values[1] == minute then
        for i = 1, #values - 1 do
          if i == 20 then
            if values[i + 1] > merged[i] then merged[i] = values[i + 1] end
          else
            merged[i] = merged[i] + values[i + 1]
          end
        end
      end
    end
  end
  local line = tostring(minute) .. " " .. table.concat(merged, " ")
  if #line >= row_size then return false, merged[1], true end
  if is_new_minute then
    assert(file:seek("set", #header))
    assert(file:write(string.format("%015d\n", minute)))
  end
  assert(file:seek("set", position(minute, minutes, row_size)))
  assert(file:write(line, string.rep(" ", row_size - #line - 1), "\n"))
  return is_new_minute, merged[1], false
end

local function update_daily(path, day_index, period, delta, is_new_minute, minute_chars)
  local file = io.open(path, "r+b")
  if not file then
    file = io.open(path, "w+b")
    if not file then return end
    file:write(header .. "000000000000000\n")
    file:seek("set", 0)
  end
  local ok = pcall(function()
    if file:read(#header) ~= header then return end
    local last = tonumber(file:read(16))
    if not last then return end
    if last > 0 and day_index < last and last - day_index <= 1 then
      return
    end
    if last > 0 and (day_index < last or day_index > last + 1) then
      clear_gap(file, last, day_index, days_cap, daily_row_size)
    end
    -- 1..20: counts, 21:active_minutes, 22:peak_minute_chars, 23..26:period_chars[1..4]
    local merged = {}
    for i = 1, 20 do merged[i] = delta[i] end
    merged[21] = 1
    merged[22] = minute_chars
    merged[23], merged[24], merged[25], merged[26] = 0, 0, 0, 0
    merged[22 + period] = delta[1]
    if last == day_index then
      assert(file:seek("set", position(day_index, days_cap, daily_row_size)))
      local row = file:read(daily_row_size)
      if row then
        local values = {}
        for value in row:gmatch("%d+") do values[#values + 1] = tonumber(value) end
        if #values == 27 and values[1] == day_index then
          for i = 1, 19 do merged[i] = merged[i] + values[i + 1] end
          if values[21] > merged[20] then merged[20] = values[21] end
          merged[21] = values[22] + (is_new_minute and 1 or 0)
          if merged[21] == 0 then merged[21] = 1 end
          merged[22] = values[23] > minute_chars and values[23] or minute_chars
          for p = 1, 4 do merged[22 + p] = values[23 + p] + (p == period and delta[1] or 0) end
        end
      end
    end
    local line = tostring(day_index) .. " " .. table.concat(merged, " ")
    if #line >= daily_row_size then return end
    if day_index ~= last then
      assert(file:seek("set", #header))
      assert(file:write(string.format("%015d\n", day_index)))
    end
    assert(file:seek("set", position(day_index, days_cap, daily_row_size)))
    assert(file:write(line, string.rep(" ", daily_row_size - #line - 1), "\n"))
  end)
  file:close()
  return ok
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
  local file = io.open(path, "r+b")
  if not file then return end
  local now = os.time()
  local ok, is_new_minute, minute_chars, skipped = pcall(update_minute, file, math.floor(now / 60), delta)
  file:close()
  if ok and not skipped then
    local day_index, period = local_day_and_period(now)
    pcall(update_daily, daily_path, day_index, period, delta, is_new_minute, minute_chars)
  end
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
