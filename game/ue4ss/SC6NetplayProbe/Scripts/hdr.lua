-- HDR output (design docs/superpowers/specs/2026-12-18-hdr-output-design.md), runs on the game thread from main.lua.
-- sc6probe_hdr.txt (bridge/src/hdr.js hdrLine): "<on 0|1> <device 5|6> <sat> <con> <gamma> <gain> <hi> <sh> <hud> <w> <h>"
-- On: the engine's scRGB output (r.HDR.Display.OutputDevice must be set at runtime: from Engine.ini it does not take,
-- and only a change to another value and back makes it take - MODLOG 2026-12-18), the HUD level, the screen's
-- resolution, and a colour grade on every PostProcessVolume and CameraComponent (each object's own values times the
-- slider; the HDR path ignores the game's SDR film tuning). Off: every graded object gets its own values back.
-- No file = nothing is touched.
local M = {}

local FIELDS = { "ColorSaturation", "ColorContrast", "ColorGamma", "ColorGain", "ColorGainHighlights", "ColorGainShadows" }
local orig = {}          -- key (address + full name) -> { field -> {X,Y,Z,W,on} }: the object's own values
local graded = {}        -- key -> grade version applied
local version = 0
local grade = nil        -- field -> multiplier, nil = off
local last, lastDev, lastRes, lastHud = nil, nil, nil, nil
local dirtyAt = nil      -- a new volume or camera appeared (level load): grade it once it has its level values
local hooked = false

local function log(s) print("[SC6Probe] hdr: " .. s .. "\n") end

local function targets()
  local t = {}
  for _, cls in ipairs({ "PostProcessVolume", "CameraComponent" }) do
    local all = FindAllOf(cls)
    if all then
      for _, o in ipairs(all) do
        if o:IsValid() then
          local name = o:GetFullName()
          if not name:find("Default__") then t[#t + 1] = { o = o, pp = cls == "PostProcessVolume", key = tostring(o:GetAddress()) .. " " .. name } end
        end
      end
    end
  end
  return t
end

local function snap(s, f)
  local v = s[f]
  return { X = v.X, Y = v.Y, Z = v.Z, W = v.W, on = s["bOverride_" .. f] }
end

-- grade (or restore) every object that is not at the current version; objects gone since the last pass are forgotten,
-- so a new object at a reused address never gets an old object's values back
local function pass()
  local seen, n = {}, 0
  for _, e in ipairs(targets()) do
    seen[e.key] = true
    local s = e.pp and e.o.Settings or e.o.PostProcessSettings
    if s and graded[e.key] ~= version then
      if not orig[e.key] then
        orig[e.key] = {}
        for _, f in ipairs(FIELDS) do orig[e.key][f] = snap(s, f) end
      end
      for _, f in ipairs(FIELDS) do
        local b, v = orig[e.key][f], s[f]
        if grade then
          local m, base = grade[f], b.on and b or { X = 1, Y = 1, Z = 1, W = 1 }
          v.X, v.Y, v.Z, v.W = base.X * m, base.Y * m, base.Z * m, base.W * m
          s["bOverride_" .. f] = true
        else
          v.X, v.Y, v.Z, v.W = b.X, b.Y, b.Z, b.W
          s["bOverride_" .. f] = b.on
        end
      end
      if grade and not e.pp and e.o.PostProcessBlendWeight < 1 then e.o.PostProcessBlendWeight = 1 end
      graded[e.key] = version
      n = n + 1
    end
  end
  for k in pairs(orig) do if not seen[k] then orig[k] = nil; graded[k] = nil end end
  if not grade then orig, graded = {}, {} end
  return n
end

local function watchNew()
  if hooked then return end
  hooked = true
  for _, cls in ipairs({ "/Script/Engine.PostProcessVolume", "/Script/Engine.CameraComponent" }) do
    pcall(NotifyOnNewObject, cls, function() if grade then dirtyAt = os.time() + 2 end end)
  end
end

-- console(cmd) -> true when the command ran (needs a PlayerController)
function M.poll(modDir, console)
  local f = io.open(modDir .. "sc6probe_hdr.txt", "r")
  local text = nil
  if f then text = f:read("*a"); f:close() end
  if text and text ~= last then
    local w = {}
    for x in text:gmatch("%S+") do w[#w + 1] = tonumber(x) end
    if #w == 11 then
      local on = w[1] == 1
      if on then
        watchNew()
        local dev = tostring(math.floor(w[2]))
        if dev ~= lastDev then
          if not (console("r.HDR.Display.OutputDevice 3") and console("r.HDR.Display.OutputDevice " .. dev)) then return end
          lastDev = dev
        end
        local res = string.format("%dx%d", w[10], w[11])
        if res ~= lastRes then
          if not console("r.SetRes " .. res .. "wf") then return end
          lastRes = res
        end
        if w[9] ~= lastHud then
          if not console(string.format("r.HDR.UI.Level %.2f", w[9])) then return end
          lastHud = w[9]
        end
        grade = { ColorSaturation = w[3], ColorContrast = w[4], ColorGamma = w[5], ColorGain = w[6], ColorGainHighlights = w[7], ColorGainShadows = w[8] }
      elseif grade then
        grade = nil
      else
        last = text
        return
      end
      version = version + 1
      local ok, n = pcall(pass)
      log(string.format("%s, device %s, hud %s, %s objects %s", on and "on" or "off", tostring(lastDev), tostring(lastHud), ok and tostring(n) or ("error " .. tostring(n)), on and "graded" or "restored"))
    end
    last = text
  elseif not text and grade then             -- the file went away: restore
    grade = nil; version = version + 1; last = nil
    pcall(pass)
    log("file removed - grade restored")
  end
  if dirtyAt and os.time() >= dirtyAt then
    dirtyAt = nil
    local ok, n = pcall(pass)
    if ok and n > 0 then log("graded " .. n .. " new objects") elseif not ok then log("grade error " .. tostring(n)) end
  end
end

return M
