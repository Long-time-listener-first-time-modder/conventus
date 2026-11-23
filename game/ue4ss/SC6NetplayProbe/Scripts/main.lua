-- SC6 Netplay probe: read-only. Logs battle-manager state once a second while a battle exists.
-- Verifies the hook points found in the SDK dump (ALuxBattleManager, ULuxBattleSetup, FrameInputLog/Sync).
local TAG = "[SC6Probe] "
local function log(s) print(TAG .. s .. "\n") end

local function safe(f, ...) local ok, v = pcall(f, ...) if ok then return v end return nil end
local function valid(o) return o ~= nil and safe(function() return o:IsValid() end) end

local last = ""
local function describe()
  local bm = FindFirstOf("LuxBattleManager")
  if not valid(bm) then return "no battle manager" end
  local parts = {}
  local tick = bm.BattleTickInfo
  parts[#parts+1] = string.format("mode=%s tickState=%s round=%s time=%s scFrame=%s",
    tostring(bm.BattleMode), tostring(bm.BattleTickState),
    tostring(safe(function() return tick.InputRound end)), tostring(safe(function() return tick.InputTime end)),
    tostring(safe(function() return tick.ScBattleFrame end)))
  local il = bm.BattleFrameInputLog
  if valid(il) then
    parts[#parts+1] = string.format("inputLog=%s delay=%s players=%s localMask=%s gameTime=%s",
      il:GetClass():GetFName():ToString(), tostring(il.InputDelay), tostring(il.PlayerNum),
      tostring(il.LocalInputMask), tostring(il.GameTime))
  end
  local setup = safe(function() return bm:GetBattleSetup() end)
  if valid(setup) then
    local rule = setup.BattleRule
    parts[#parts+1] = string.format("seed=%s ruleType=%s time=%s", tostring(rule.RandomSeed), tostring(rule.Type), tostring(rule.Time))
    for _, side in ipairs({"PlayerLeft", "PlayerRight"}) do
      local p = setup[side]
      if valid(p) then
        parts[#parts+1] = string.format("%s char=%s style=%s weapon=%s device=%s", side,
          tostring(p.BattleDNA.Character), tostring(p.BattleDNA.STYLE), tostring(p.BattleDNA.WEAPON), tostring(p.InputDeviceID))
      end
    end
    if valid(setup.StageSetup) then parts[#parts+1] = "stage=" .. tostring(setup.StageSetup.StageIndex) end
  end
  local res = bm.BattleResult
  parts[#parts+1] = "matchDecided=" .. tostring(safe(function() return bm:IsMatchDecided() end))
  return table.concat(parts, " | ")
end

LoopAsync(1000, function()
  ExecuteInGameThread(function()
    local s = safe(describe) or "describe() failed"
    if s ~= last then log(s); last = s end
  end)
  return false
end)

-- Log battle-mode transitions via the UFunctions we can see.
for _, fn in ipairs({
  "/Script/LuxorGame.LuxBattleManager:RestartBattle",
  "/Script/LuxorGame.LuxBattleManager:FinishSublevelChange",
}) do
  local ok, err = pcall(RegisterHook, fn, function() log("hook " .. fn) end)
  log((ok and "hooked " or "could not hook ") .. fn .. (ok and "" or (": " .. tostring(err))))
end

log("probe loaded")
