-- SPDX-License-Identifier: MIT
-- SC6 Netplay probe (dev build).
--  * Logs battle-manager state changes (mode / round / match decided).
--  * Latches the winner on the FIRST matchDecided=true edge and writes it to result.txt.
--  * Optional character/seed override: if override.txt exists in this mod folder, its values are written into
--    the battle setup at the earliest hook that fires (to find which hook runs before assets load).
--    override.txt format (one per line):  left=11  right=12  seed=12345
local TAG = "[SC6Probe] "
local function log(s) print(TAG .. s .. "\n") end
local function safe(f, ...) local ok, v = pcall(f, ...) if ok then return v end return nil end
local function valid(o) return o ~= nil and safe(function() return o:IsValid() end) == true end

local MOD_DIR = "ue4ss/Mods/SC6NetplayProbe/"   -- relative to the exe folder (UE4SS working dir)
-- Build stamp (version guard): must equal SC6_NETCODE in sc6hook.c and NETCODE in bridge/src/config.js. The launcher
-- reads it from this file on disk; sc6probe_info.txt says what this game process loaded.
local MOD_NETCODE = 1
pcall(function() local f = io.open(MOD_DIR .. "sc6probe_info.txt", "w") if f then f:write("netcode=" .. MOD_NETCODE .. "\n") f:close() end end)

-- ---------- battle manager (cached, never scanned for) ----------
-- CRASH 2026-11-23 12:44 (UE4SS.dll+0xC7341D reading 0xA, inside process_lua_function, mid round 2 right after the
-- mid-match sublevel load): the 250 ms poll called FindFirstOf("LuxBattleManager"), which walks every UObject while
-- the async loader may be constructing some. Same family as the 08:16 stage-select crash. Rule: no periodic
-- FindFirstOf/FindAllOf. The manager is captured when it is constructed and re-checked by validity + name.
local cachedBM = nil
pcall(NotifyOnNewObject, "/Script/LuxorGame.LuxBattleManager", function(obj) cachedBM = obj end)
local inCreator = false   -- Character Creation is open: its Edit makes a fighter setup too, and the last match's override.txt is still there
local function battleManager()
  local bm = cachedBM
  if bm == nil then return nil end
  local ok = valid(bm) and (safe(function() return bm:GetFName():ToString() end) or ""):find("^LuxBattleManager") ~= nil
  if not ok then cachedBM = nil; return nil end
  return bm
end
-- after a hot reload in the middle of a battle the constructor has already run: look it up once, at load only
do local bm = safe(function() return FindFirstOf("LuxBattleManager") end); if valid(bm) then cachedBM = bm end end

-- ---------- override file ----------
local function readOverride()
  local f = io.open(MOD_DIR .. "override.txt", "r")
  if not f then return nil end
  local o = {}
  for line in f:lines() do
    local k, v = line:match("^%s*(%a+)%s*=%s*(%-?%d+)")
    if k then o[k] = tonumber(v) end
  end
  f:close()
  return next(o) and o or nil
end

-- The fighter is ULuxBattlePlayerSetup.CreationProfile -> ULuxCreationProfile.STYLE (ELuxFightStyle).
-- Preset profiles are likely shared, so never write STYLE: point the setup at an existing profile with the wanted STYLE.
local function findProfileFor(style)
  local best = nil
  for _, prof in ipairs(FindAllOf("LuxCreationProfile") or {}) do
    if valid(prof) and not prof:GetFName():ToString():find("^Default__") and safe(function() return prof.STYLE end) == style then
      best = prof
      break
    end
  end
  return best
end

local creation = { product = {}, name = {}, token = 0 }   -- this match's created fighters ("created fighters" below)
local colorProfileFor   -- (style, color) -> the fighter's preset profile RP_<color><code>; defined below codeForStyle

local function applyToPlayerSetup(ps, style, where, color, weapon)
  if not valid(ps) or style == nil then return false end
  if ps:GetFName():ToString():find("^Default__") then log("refusing to write a default object (" .. where .. ")"); return false end
  local before = safe(function() return ps:GetFightStyle() end)
  local want = color and colorProfileFor and colorProfileFor(style, color) or nil
  local cur = safe(function() return ps.CreationProfile:GetFName():ToString() end)
  -- weapon: LuxBattlePlayerSetup.WeaponVariation (EWV_00..; 0 = the fighter's first weapon)
  if weapon and safe(function() return ps.WeaponVariation end) ~= weapon then
    local wok = pcall(function() ps.WeaponVariation = weapon end)
    log(string.format("weapon %s: variation -> %d (%s, now %s)", where, weapon, wok and "ok" or "FAILED", tostring(safe(function() return ps.WeaponVariation end))))
  end
  if before == style and (not want or cur == want:GetFName():ToString()) then log(string.format("override %s: %s already style %d (%s)", where, ps:GetFName():ToString(), style, tostring(cur))); return true end
  local prof = want or findProfileFor(style)
  if not prof then log(string.format("override %s: no loaded profile with STYLE=%d (hover that character once to load it)", where, style)); return false end
  local ok = pcall(function() ps.CreationProfile = prof end)
  local after = safe(function() return ps:GetFightStyle() end)
  log(string.format("override %s: %s style %s -> %s via %s (%s)", where, ps:GetFName():ToString(), tostring(before),
    tostring(after), prof:GetFName():ToString(), ok and "ok" or "FAILED"))
  return ok and after == style
end

-- a created fighter: the side's setup points at the profile the DLL built (its own weapon and colours, never changed)
local function applyCreation(ps, side, where)
  local prof = creation.product[side]
  if not valid(prof) or not valid(ps) or ps:GetFName():ToString():find("^Default__") then return false end
  local cur = safe(function() return ps.CreationProfile end)
  if valid(cur) and cur:GetAddress() == prof:GetAddress() then return true end
  local ok = pcall(function() ps.CreationProfile = prof end)
  log(string.format("creation %s: %s -> created fighter '%s' (style now %s, %s)", where, ps:GetFName():ToString(),
    tostring(creation.name[side]), tostring(safe(function() return ps:GetFightStyle() end)), ok and "ok" or "FAILED"))
  return ok
end

local function applyToBattleSetup(setup, where)
  local o = readOverride()
  if not o or not valid(setup) then return end
  if creation.sync then creation.sync(o) end
  if creation.product.L then applyCreation(setup.PlayerLeft, "L", where .. " L")
  else applyToPlayerSetup(setup.PlayerLeft, o.left, where .. " L", o.leftColor, o.leftWeapon) end
  if creation.product.R then applyCreation(setup.PlayerRight, "R", where .. " R")
  else applyToPlayerSetup(setup.PlayerRight, o.right, where .. " R", o.rightColor, o.rightWeapon) end
  if o.seed then
    local ok = pcall(function() setup.BattleRule.RandomSeed = o.seed end)
    log(string.format("override %s: seed -> %d (%s)", where, o.seed, ok and "ok" or "FAILED"))
  end
end


-- Which getter returns the roster character? BattleDNA.Character reads 1 for every pick (Talim vs Hwangseo
-- showed L=1 R=1), so log every candidate getter on a player setup.
local function describeSide(ps)
  if not valid(ps) then return "invalid" end
  local function call(fn) return tostring(safe(function() return ps[fn](ps) end)) end
  return string.format("GetCharacter=%s GetFightStyle=%s GetStyle=%s EdgeMasterStyle=%s DNA.char=%s DNA.style=%s DNA.orig=%s DNA.weapon=%s",
    call("GetCharacter"), call("GetFightStyle"), call("GetStyle"),
    tostring(safe(function() return ps.EdgeMasterStyle end)),
    tostring(safe(function() return ps.BattleDNA.Character end)), tostring(safe(function() return ps.BattleDNA.STYLE end)),
    tostring(safe(function() return ps.BattleDNA.OriginalStyle end)), tostring(safe(function() return ps.BattleDNA.WEAPON end)))
end


-- Machine-readable line for tools/research/setupscan.py: address + known values of a live player setup.
local function emitSetupAddr(ps, tag)
  if not valid(ps) then return end
  local fs = safe(function() return ps:GetFightStyle() end)
  local ch = safe(function() return ps:GetCharacter() end)
  local addr = safe(function() return ps:GetAddress() end)
  if addr and fs and ch then
    log(string.format("SETUPADDR 0x%X fight=%d char=%d tag=%s name=%s", addr, fs, ch, tag, ps:GetFName():ToString()))
  end
end

-- ---------- hooks: which of these fire, and in what order? ----------
local function hookLog(path, onCall)
  local ok, err = pcall(RegisterHook, path, function(ctx, ...)
    log("hook " .. path)
    if onCall then safe(onCall, ctx, ...) end
  end)
  if not ok then log("could not hook " .. path .. ": " .. tostring(err)) end
end

local function portableSetup(ctx)
  local pb = ctx:get()
  return valid(pb) and pb.BattleSetup or nil
end

hookLog("/Script/LuxorGame.LuxPortableBattle:CreatePortableBattle", function(ctx, setupParam)
  local s = safe(function() return setupParam:get() end)
  applyToBattleSetup(s, "CreatePortableBattle")
end)
hookLog("/Script/LuxorGame.LuxPortableBattle:OverrideBattleSetup", function(ctx, setupParam)
  local s = safe(function() return setupParam:get() end)
  applyToBattleSetup(s, "OverrideBattleSetup")
end)
hookLog("/Script/LuxorGame.LuxPortableBattle:RequestLoad", function(ctx) applyToBattleSetup(portableSetup(ctx), "RequestLoad") end)
hookLog("/Script/LuxorGame.LuxPortableBattle:SpawnBattleManager", function(ctx) applyToBattleSetup(portableSetup(ctx), "SpawnBattleManager") end)
hookLog("/Script/LuxorGame.LuxPortableBattle:OverridePlayerSetupLeft")
hookLog("/Script/LuxorGame.LuxPortableBattle:OverridePlayerSetupRight")
-- CreatePlayerSetup is a factory: its hook Context is the class default object (Default__LuxBattlePlayerSetup),
-- NOT the new setup. Never write to the context. Track real instances as they are constructed instead, and
-- after the factory returns, apply the override to the newest instance.
local cpsCount, newestSetup = 0, nil
pcall(NotifyOnNewObject, "/Script/LuxorGame.LuxBattlePlayerSetup", function(obj) newestSetup = obj end)

pcall(RegisterHook, "/Script/LuxorGame.LuxBattlePlayerSetup:CreatePlayerSetup", function() end, function(ctx)
  cpsCount = cpsCount + 1
  local ps = newestSetup
  if not valid(ps) then log("post CreatePlayerSetup #" .. cpsCount .. ": no new instance seen"); return end
  local name = ps:GetFName():ToString()
  if name:find("^Default__") then log("post CreatePlayerSetup: newest is a default object, skipping"); return end
  local ident = safe(function() return ps.Identifier:ToString() end) or "?"
  local dev = safe(function() return ps.InputDeviceID end)
  local ch = safe(function() return ps.BattleDNA.Character end)
  log(string.format("post CreatePlayerSetup #%d %s ident=%s device=%s char=%s | %s", cpsCount, name, ident, tostring(dev), tostring(ch), describeSide(ps)))
  emitSetupAddr(ps, "factory")
  -- No override here: preview setups are not the ones that fight (verified 2026-11-23 01:00).
end)
hookLog("/Script/LuxorGame.LuxBattleManager:FinishSublevelChange")
hookLog("/Script/LuxorGame.LuxBattleManager:RestartBattle")

local newSetups = 0
pcall(NotifyOnNewObject, "/Script/LuxorGame.LuxBattleSetup", function(obj)
  newSetups = newSetups + 1
  log("new LuxBattleSetup #" .. newSetups .. " " .. tostring(safe(function() return obj:GetFullName() end)))   -- nil while it is built
end)
pcall(NotifyOnNewObject, "/Script/LuxorGame.LuxPortableBattle", function(obj)
  log("new LuxPortableBattle " .. tostring(safe(function() return obj:GetFullName() end)))
end)


-- ---------- loading-time override ----------
-- After the confirm the game natively builds the LuxBattleSetup that will fight (~25 s before STAGE_INTRO in testing).
-- While no battle manager exists, poll fast and repoint each side's CreationProfile + seed as soon as both players exist.
local seenSetups = {}
local warned = {}          -- log each failure once per setup+side
local function pairs_sides(L, R, lf, rf, o)
  local list = { {"L", L, lf, o.left, o.leftColor, o.leftWeapon}, {"R", R, rf, o.right, o.rightColor, o.rightWeapon} }
  local i = 0
  return function() i = i + 1; local e = list[i]; if e then return e[1], e[2], e[3], e[4], e[5], e[6] end end
end

-- The game builds ONE LuxBattleSetup at boot (with LuxPortableBattle_0) and reuses it for every match. Find it once,
-- while sitting in the menus (before char select starts), and from then on only read that object.
-- Scanning every LuxBattleSetup 20x/s crashed the game once at stage select (2026-11-23 08:16:12, UE4SS.dll+0xC81B58
-- reading 0x5E): a setup still being built held a garbage PlayerLeft/Right pointer (0x53) and the validity check
-- dereferenced it. Never poll objects the game may be constructing.
local stableSetup, stableAddr = nil, nil
local function getStableSetup()
  if stableSetup and valid(stableSetup) and stableSetup:GetAddress() == stableAddr then return stableSetup end
  stableSetup, stableAddr = nil, nil
  if cpsCount > 0 then return nil end            -- only (re)discover it at the menus, never mid-selection
  for _, bs in ipairs(FindAllOf("LuxBattleSetup") or {}) do
    if valid(bs) and not bs:GetFName():ToString():find("^Default__") then
      stableSetup, stableAddr = bs, bs:GetAddress()
      log(string.format("override loading: using battle setup %s at 0x%X", bs:GetFName():ToString(), stableAddr))
      return bs
    end
  end
  return nil
end

local function overrideLoadingSetups()
  if inCreator then return end
  local o = readOverride()
  if not o then return end
  if creation.sync then creation.sync(o) end
  if battleManager() then return end
  local bs = getStableSetup()
  if bs then
      local L, R = safe(function() return bs.PlayerLeft end), safe(function() return bs.PlayerRight end)
      if valid(L) and valid(R) then
        local key = bs:GetAddress()
        local lf, rf = safe(function() return L:GetFightStyle() end), safe(function() return R:GetFightStyle() end)
        -- The game reuses ONE LuxBattleSetup (made at boot with LuxPortableBattle_0, also used by the menu background)
        -- for every match, so don't skip it: just do nothing until char select has started.
        if cpsCount > 0 and not seenSetups[key] then
          seenSetups[key] = true
          log(string.format("override loading: watching %s L=%s R=%s seed=%s at %.3f", bs:GetFName():ToString(),
            tostring(lf), tostring(rf), tostring(safe(function() return bs.BattleRule.RandomSeed end)), os.clock()))
        end
        if cpsCount > 0 then
        for side, ps, cur, want, color, weapon in pairs_sides(L, R, lf, rf, o) do
          if creation.product[side] then applyCreation(ps, side, "loading " .. side); want, color, weapon = nil, nil, nil end
          local wkey = key .. side .. tostring(cur) .. tostring(color)
          -- the colour is the preset profile itself (RP_<color><code>): a fighter already right can still need one
          local wrongColor = color and want == cur and not warned[wkey .. "c"] and (function()
            local cp = colorProfileFor(want, color)
            return cp and safe(function() return ps.CreationProfile:GetFName():ToString() end) ~= cp:GetFName():ToString()
          end)()
          local wrongWeapon = weapon and want == cur and not warned[wkey .. "w"] and safe(function() return ps.WeaponVariation end) ~= weapon
          if want and (cur ~= want or wrongColor or wrongWeapon) and not warned[wkey] then
            if not applyToPlayerSetup(ps, want, "loading " .. side .. " " .. bs:GetFName():ToString(), color, weapon) then warned[wkey] = true end
            if wrongColor then warned[wkey .. "c"] = true end
            if wrongWeapon then warned[wkey .. "w"] = true end
          end
        end
        if o.seed and safe(function() return bs.BattleRule.RandomSeed end) ~= o.seed then
          local ok = pcall(function() bs.BattleRule.RandomSeed = o.seed end)
          log(string.format("override loading seed %s -> %d (%s)", bs:GetFName():ToString(), o.seed, ok and "ok" or "FAILED"))
        end
        end
      end
  end
end

-- All periodic Lua runs on the game thread. LoopAsync ran Lua on a second OS thread concurrently with game-thread
-- Lua (hooks, ExecuteInGameThread) and crashed the Lua VM at random moments (MODLOG: crashes 08:16, 12:44, 15:27).
local function gameLoop(ms, fn)
  if LoopInGameThreadWithDelay then
    LoopInGameThreadWithDelay(ms, fn)
  else
    LoopAsync(ms, function() ExecuteInGameThread(fn); return false end)
  end
end

gameLoop(100, function() local ok, err = pcall(overrideLoadingSetups); if not ok then log("override poll error: " .. tostring(err)) end end)


-- ---------- HUD-name probe (read-only) ----------
-- The HUD nameplate kept the select-screen pick after a successful fighter swap. Candidates:
-- ULuxUIBattleLauncher (own PlayerLeft/Right + per-side UI setting with CharaCode; GetBattleCharaName/Code)
-- and ULuxUIGameContent:GetCharaCodeByFightStyle. Log what they return and whether the HUD calls them hookably.
local function str(v)
  if v == nil then return "nil" end
  local t = type(v)
  if t == "string" or t == "number" or t == "boolean" then return tostring(v) end
  local ok, s = pcall(function() return v:ToString() end)
  if ok and s then return "'" .. tostring(s) .. "'" end
  ok, s = pcall(function() return v:get():ToString() end)
  if ok and s then return "'" .. tostring(s) .. "'" end
  return "<" .. t .. ">"
end

-- Character code and name per fight style, from the game's LuxUIGameContent (cached: object lookups are costly).
local function gameContent()
  local gc = FindFirstOf("LuxUIGameContent")
  if valid(gc) then return gc end
  return StaticFindObject("/Script/LuxorGame.Default__LuxUIGameContent")
end

local codeCache, nameCache = {}, {}
local function codeForStyle(style, gc)              -- gc: the game content object, if the caller has it already
  if codeCache[style] then return codeCache[style] end
  gc = gc or gameContent()
  local code = valid(gc) and safe(function() return gc:GetCharaCodeByFightStyle(style):ToString() end)
  if code and code ~= "" then codeCache[style] = code end
  return code
end
-- color: the fighter's preset costume colour profile RP_<color><code minus its first digit> (RP_00C, RP_10C .. RP_30C;
-- DLC ones under /Game/DLC/NN/). A loaded one is used; otherwise it is loaded from the game files.
colorProfileFor = function(style, color)
  local code = codeForStyle(style)
  if not code or not color or color < 0 or color > 9 then return nil end
  local name = string.upper("RP_" .. color .. code:sub(2))
  for _, prof in ipairs(FindAllOf("LuxCreationProfile") or {}) do
    if valid(prof) and string.upper(prof:GetFName():ToString()) == name then return prof end
  end
  local dirs = { "/Game/Chara/RegularProfile/" }
  for n = 1, 14 do dirs[#dirs + 1] = string.format("/Game/DLC/%02d/Chara/RegularProfile/", n) end
  for _, d in ipairs(dirs) do
    local ok, o = pcall(LoadAsset, d .. name .. "." .. name)
    if ok and valid(o) then log("color: loaded " .. d .. name); return o end
  end
  log("color: no profile " .. name)
  return nil
end

local function nameForStyle(style)
  if nameCache[style] then return nameCache[style] end
  local code = codeForStyle(style)
  local gc = gameContent()
  local name = code and valid(gc) and safe(function() return gc:GetCharaNameByCharaCode(code, 0):ToString() end)
  if name and name ~= "" then nameCache[style] = name end
  return name
end

-- (GetBattleCharaCode/Name post-hooks removed: diagnostics only; the HUD fix sets the nameplate widgets directly)


-- REMOVED 2026-11-23: rewriting the launcher's per-side UI setting via UMGUtilUIDataObjectLibrary CRASHED the game.
-- FUIDataObject has no reflected fields, so UE4SS hands Lua an empty table; passing that back as the struct made
-- native code read garbage (crash right after "GetField(CharaCode): ok, out keys="). Never pass FUIDataObject from Lua.


-- REMOVED 2026-11-23 01:48: scanNameplates (read SourceText/DisplayText of all ~1900 UITextFields at fight start)
-- crashed the game once (race with widgets being built/destroyed). Nameplates are known: CockpitBase P1/P2CharacterName.


-- HUD nameplates = CockpitBase_C_*.WidgetTree_*.P1CharacterName / P2CharacterName (UITextField), found 2026-11-23 01:24.
-- While an override is active, set them to the overridden fighters' names via the plain FString setter.
-- (Never the FUIDataObject route: that crashed. FString params from Lua strings are marshalled safely by UE4SS.)
-- Cached per widget name; the FindAllOf scan runs only when the cached widget is gone (once per battle HUD), not at
-- every mode/round change (periodic object scans crashed UE4SS twice, see battleManager()).
local nameplateCache = {}   -- which -> the live HUD instances of that field
-- rescan: look again (stage intro and the first round's start: the HUD on screen may be created after loading).
-- Only live HUD instances (CockpitBase_C_<n>), never the widget class's template tree or a Default__ object.
local function findNameplates(which, rescan)
  local list = nameplateCache[which]
  if list and not rescan then
    local live = {}
    for _, c in ipairs(list) do
      if valid(c) and safe(function() return c:GetFName():ToString() end) == which then live[#live + 1] = c end
    end
    if #live > 0 then nameplateCache[which] = live; return live end
  end
  local found = {}
  for _, w in ipairs(FindAllOf("UITextField") or {}) do
    if valid(w) and w:GetFName():ToString() == which then
      local full = w:GetFullName()
      if full:find("CockpitBase_C_%d") and not full:find("Default__") then
        found[#found + 1] = w
        log(string.format("nameplate %s: HUD field %X %s", which, w:GetAddress(), full))
      end
    end
  end
  nameplateCache[which] = (#found > 0) and found or nil
  return found
end

local function readText(w)
  return safe(function() return w.SourceText:ToString() end), safe(function() return w.DisplayText:ToString() end)
end

local nameplateLast = {}
local function applyNameplates(tag, rescan)
  if inCreator then return end                                       -- its Mock Battle shows the game's own names, not the last match's
  local o = readOverride()
  if not o then return end
  for side, which in pairs({[0] = "P1CharacterName", [1] = "P2CharacterName"}) do
    local style = (side == 0) and o.left or o.right
    local want = creation.name[side == 0 and "L" or "R"] or (style and nameForStyle(style))
    local list = want and findNameplates(which, rescan) or {}
    for _, w in ipairs(list) do
      local src, disp = readText(w)
      if src ~= want or disp ~= want then
        local ok, err = pcall(function() w:SetOriginalText(want) end)
        local src2, disp2 = readText(w)
        if disp2 ~= want then
          local ok2 = pcall(function() w:SetConvertText(want) end)
          src2, disp2 = readText(w)
          log(string.format("nameplate %s (%s): SetOriginalText %s, SetConvertText %s -> source='%s' display='%s'",
            which, tag, ok and "ok" or tostring(err), ok2 and "ok" or "FAILED", tostring(src2), tostring(disp2)))
        else
          -- first time, or the game wrote its own name over ours (logged: shows when the game refreshes the HUD)
          log(string.format("nameplate %s %X (%s): '%s' -> '%s'%s", which, w:GetAddress(), tag, tostring(disp), want,
            nameplateLast[which] == want and " (the game had overwritten it)" or ""))
        end
      end
    end
    if #list > 0 then nameplateLast[which] = want
    elseif want and nameplateLast[which] ~= "missing" then
      nameplateLast[which] = "missing"
      log("nameplate " .. which .. " not found (" .. tag .. ")")
    end
  end
end


-- ---------- native input hook (hook/sc6hook.dll) ----------
-- Loads the frame-exact FetchPlayerInput detour. The DLL installs itself on its own thread, verifies the 15 prologue
-- bytes first, and does nothing until sc6hook_ctl.txt (next to it) says mode=test. Results go to sc6hook.log.
local function loadNativeHook()
  if type(package) ~= "table" or type(package.loadlib) ~= "function" then
    log("hook: package.loadlib is not available in this Lua; use an injector instead")
    return
  end
  local f, err, where = package.loadlib(MOD_DIR .. "sc6hook.dll", "*")
  if f then log("hook: sc6hook.dll loaded (see sc6hook.log)") else log("hook: loadlib failed: " .. tostring(err) .. " " .. tostring(where)) end
end
pcall(loadNativeHook)

-- ---------- state polling + winner latch ----------
local lastKey, lastDecided = "", false
local battleFileFor = nil   -- input log address last written to sc6hook_battle.txt
local appliedForManager = nil
local reportedForManager = nil  -- report each battle's result once (the end replay re-raises matchDecided)

-- ---------- audio category test hook (lab only) ----------
-- sc6probe_audio.txt: one "Category=volume" per line (CriWare UAtomCategory, runtime only, not saved). Applied once
-- per new file content; logs the volume before and after so unknown category names show up in the log.
local audioApplied = nil
local function applyAudioFile()
  local f = io.open(MOD_DIR .. "sc6probe_audio.txt", "r")
  if not f then audioApplied = nil; return end
  local txt = f:read("*a"); f:close()
  if txt == audioApplied then return end
  audioApplied = txt
  local cat = StaticFindObject("/Script/CriWareRuntime.Default__AtomCategory")
  if not valid(cat) then log("audio: UAtomCategory default object not found"); return end
  for name, vol in txt:gmatch("([%w_]+)%s*=%s*([%d%.]+)") do
    local before = safe(function() return cat:GetVolumeByName(name) end)
    local ok, err = pcall(function() cat:SetVolumeByName(name, tonumber(vol)) end)
    local after = safe(function() return cat:GetVolumeByName(name) end)
    log(string.format("audio: %s volume %s -> %s (set %s%s)", name, tostring(before), tostring(after), vol, ok and "" or (" FAILED " .. tostring(err))))
  end
end

local function poll()
  safe(applyAudioFile)
  local bm = battleManager()
  if not bm then
    if lastKey ~= "none" then log("no battle manager"); lastKey = "none" end
    lastDecided = false
    if battleFileFor then os.remove(MOD_DIR .. "sc6hook_battle.txt"); battleFileFor = nil; log("hook: battle file removed") end
    return
  end
  -- tell sc6hook.dll where this battle's input log is (frame key for netplay); once per input log object
  local ilog = safe(function() return bm.BattleFrameInputLog end)
  if valid(ilog) and battleFileFor ~= ilog:GetAddress() then
    local f = io.open(MOD_DIR .. "sc6hook_battle.txt", "w")
    if f then
      f:write(string.format("inputlog=%X\nmanager=%X\n", ilog:GetAddress(), bm:GetAddress())); f:close()
      battleFileFor = ilog:GetAddress()
      log(string.format("hook: battle file written (input log 0x%X)", battleFileFor))
    end
  end
  local tick = bm.BattleTickInfo
  if not tick then return end                          -- not set up yet (a nil index here threw every 250 ms)
  local mode, round = bm.BattleMode, tick.InputRound
  local decided = safe(function() return bm:IsMatchDecided() end) == true
  local setup = safe(function() return bm:GetBattleSetup() end)

  -- Late fallback: if no earlier hook applied the override, apply once per battle manager and say so.
  if appliedForManager ~= bm:GetAddress() then
    appliedForManager = bm:GetAddress()
    -- Writing the setup now is too late (fighters are already loaded; verified 2026-11-23). Only report.
    local o = readOverride()
    if o and valid(setup) then
      local l = safe(function() return setup.PlayerLeft:GetFightStyle() end)
      local r = safe(function() return setup.PlayerRight:GetFightStyle() end)
      local sd = safe(function() return setup.BattleRule.RandomSeed end)
      log(string.format("battle start check: L=%s(want %s) R=%s(want %s) seed=%s(want %s) => %s, %s (setup %s%s)",
        tostring(l), tostring(o.left), tostring(r), tostring(o.right), tostring(sd), tostring(o.seed),
        (l == o.left and r == o.right) and "CHARACTERS MATCH" or "MISMATCH",
        (o.seed == nil or sd == o.seed) and "SEED MATCH" or "SEED MISMATCH", setup:GetFName():ToString(),
        (stableSetup and stableSetup == setup or (stableAddr and setup:GetAddress() == stableAddr)) and ", stable" or ""))
    end
  end

  local key = string.format("mode=%s round=%s decided=%s", tostring(mode), tostring(round), tostring(decided))
  if key ~= lastKey then
    local l = valid(setup) and valid(setup.PlayerLeft) and setup.PlayerLeft.BattleDNA.Character or "?"
    local r = valid(setup) and valid(setup.PlayerRight) and setup.PlayerRight.BattleDNA.Character or "?"
    local seed = valid(setup) and setup.BattleRule.RandomSeed or "?"
    log(string.format("%s scFrame=%s time=%s | L=%s R=%s seed=%s | roundWinner=%s",
      key, tostring(tick.ScBattleFrame), tostring(tick.InputTime), tostring(l), tostring(r), tostring(seed),
      tostring(safe(function() return bm.BattleResult.Round.WinnerIndex end))))
    pcall(applyNameplates, "mode " .. tostring(mode) .. " round " .. tostring(round), mode == 6 or (mode == 1 and round == 0))
    if mode == 6 and valid(setup) then
      log("sides at STAGE_INTRO: L[" .. describeSide(setup.PlayerLeft) .. "]")
      log("sides at STAGE_INTRO: R[" .. describeSide(setup.PlayerRight) .. "]")
      -- for tools/research/inputscan.py: the per-battle input log object (GameTime @0x3A4, InputDelay @0x390, history after 0x3B8)
      -- live input candidates for tools/research/livescan.py (read-only scan against the input log as answer key)
      for _, f in ipairs({"BattleFrameInput", "BattleCommonInput"}) do
        local o = safe(function() return bm[f] end)
        if valid(o) then
          log(string.format("LIVEINPUT %s 0x%X class=%s", f, o:GetAddress(), o:GetClass():GetFName():ToString()))
        end
      end
      local il = safe(function() return bm.BattleFrameInputLog end)
      if valid(il) then
        log(string.format("INPUTLOG 0x%X class=%s delay=%s players=%s localMask=%s", il:GetAddress(),
          il:GetClass():GetFName():ToString(), tostring(il.InputDelay), tostring(il.PlayerNum), tostring(il.LocalInputMask)))
      end
      emitSetupAddr(setup.PlayerLeft, "left")
      emitSetupAddr(setup.PlayerRight, "right")
    end
    lastKey = key
  end

  local winnerNow = safe(function() return bm.BattleResult.Match.WinnerIndex end)
  local realDecided = decided and mode == 3 and (round or -1) >= 0 and (winnerNow or -1) >= 0
  -- one report per battle: keyed by the battle's input log, since the game's own Rematch restarts the battle with the
  -- same battle manager (a new input log each time)
  local battleKey = string.format("%X/%X", bm:GetAddress(), safe(function() return bm.BattleFrameInputLog:GetAddress() end) or 0)
  if realDecided and not lastDecided and reportedForManager ~= battleKey then
    reportedForManager = battleKey
    local res = bm.BattleResult
    local mw = safe(function() return res.Match.WinnerIndex end)
    local rw = safe(function() return res.Round.WinnerIndex end)
    local rt = safe(function() return res.Round.ResultType end)
    log(string.format("MATCH DECIDED: match.WinnerIndex=%s round.WinnerIndex=%s round.ResultType=%s", tostring(mw), tostring(rw), tostring(rt)))
    local f = io.open(MOD_DIR .. "result.txt", "w")
    if f then f:write(string.format("winnerIndex=%s\nroundWinner=%s\nresultType=%s\ntime=%d\n", tostring(mw), tostring(rw), tostring(rt), os.time())); f:close() end
  end
  lastDecided = realDecided
end

gameLoop(250, function() local ok, err = pcall(poll); if not ok then log("poll error: " .. tostring(err)) end end)

local o = readOverride()
-- ---------- launcher recording: how the Versus menus drive ULuxUIBattleLauncher (direct-match research) ----------
-- Logs every launcher call with its arguments; FUIDataObject arguments are turned into JSON with the game's own
-- UMGUtilUIDataObjectLibrary.Stringify, so the same calls can be replayed at boot (Parse) without the menus.
local uidoLib
local function uido()
  if not valid(uidoLib) then uidoLib = StaticFindObject("/Script/UMGUtil.Default__UMGUtilUIDataObjectLibrary") end
  return uidoLib
end
local function launcherArg(p)
  local ok, v = pcall(function() return p:get() end)
  if not ok or v == nil then return "nil" end
  local t = type(v)
  if t == "number" or t == "boolean" or t == "string" then return tostring(v) end
  local okj, js = pcall(function() return uido():Stringify(v) end)
  if okj and js ~= nil then return "json=" .. str(js) end
  return str(v)
end
-- (the LAUNCHER recording hooks that were here also ran inside the native Setup/Start calls - removed; what they
-- recorded is in direct_versus.json and MODLOG "Direct match research")

-- scene recording: transition tags and scene data the menus use (title -> main menu -> versus -> battle)
local function sceneName(mgr)
  local ok, n = pcall(function() local s = mgr.CurrentScene; return valid(s) and s:GetFName():ToString() or "none" end)
  return ok and n or "?"
end
-- (the RegisterHooks on UIGameFlowManager:ChangeScene/OnPre/OnPostChangeScene that were here ran inside the native
-- ChangeScene call and broke it: 06:33 fault in FName::ToString, workflow wf_983815bb. Removed.)

-- the flow manager's scene table arrives once at boot as a UI data object: write it out as JSON
pcall(RegisterHook, "/Script/UMGUtil.UIGameFlowManager:CompleteToGetInitialGameSceneDataOnInitialize", function(ctx, ev)
  local js = launcherArg(ev)
  local f = io.open(MOD_DIR .. "gameflow_dump.txt", "w")
  if f then f:write(js); f:close() end
  log("gameflow: initial scene data dumped (" .. #js .. " chars)")
end)

-- ---------- direct match: start a Versus battle without the menus ----------
-- If sc6probe_direct.txt exists when the mod loads, the mod waits until the game's battle launcher exists (title
-- screen) plus a settle time, then replays what the Versus menus do (recorded 2026-11-24 with the LAUNCHER hooks):
-- Setup(<direct_versus.json parsed by the game's UIDataObject library>), versus type PvP, 3 rounds, time, Start.
local function readAll(p) local f = io.open(p, "r"); if not f then return nil end; local s = f:read("*a"); f:close(); return s end
local directWanted = readAll(MOD_DIR .. "sc6probe_direct.txt") ~= nil
if directWanted then os.remove(MOD_DIR .. "sc6probe_direct.txt") end   -- one-shot: the launcher writes it per match
os.remove(MOD_DIR .. "sc6hook_direct_state.txt")                         -- no stale "loaded" from an earlier run
-- sc6probe_park.txt (written by the launcher before it starts the game): go through the title to the main menu and wait
-- there, so a later direct match starts in ~20 s instead of a cold boot. A direct trigger wins over park.
local directPark = readAll(MOD_DIR .. "sc6probe_park.txt") ~= nil
if directPark then os.remove(MOD_DIR .. "sc6probe_park.txt") end
if directWanted then directPark = nil end
local directSeen, directDone = nil, not (directWanted or directPark)
local directIdleCheck = 0
-- The flow manager (outer of the launcher, a stable boot-time object) names the current UI scene; log each change.
-- Calling the launcher during the boot logos crashed (null read in a UFunction, 05:48): start only on the title scene.
local sceneWritten = nil   -- the scene name the launcher's file holds
local flowLauncher, lastScene, sceneSince = nil, nil, 0
local padHooksDone, directPads, directLoaded, directBattle
local directPress, directPresses, gameFlowDumped, directAsked, directInterrupt, directStarted, directBattleAsks, directCodes
local directLeave, directLeaveAsks
-- sc6probe_training.txt (launcher "Practice"): open the game's own Training mode (mainmenu --"training"-->
-- training_setup, the game's training character select); the player takes it from there with their controller
-- sc6probe_creation.txt (launcher "Character creator"): open the game's own Character Creation (mainmenu --"creation"-->
-- creation); the player takes it from there with their controller
local directMode   -- "training" | "creation" | nil (a Versus match)
-- sc6probe_practice.txt (launcher Practice): Training without the game's character select - main menu --"training"--> training_setup,
-- then the Versus direct start's Setup + Start + "battle" on the training setup scene (fighters: override.txt)
local directPractice
local function isSetupScene(n)
  return n:find("^VersusBattleSetupScene_C") or (directPractice and n:find("^TrainingBattleSetupScene_C"))
end
-- boot speed: the mod polls every 0.5 s; title presses are paced in polls (os.time() has 1 s resolution)
local directTick, directPressTick, directLogoSkip = 0, -99, nil
-- objects, UFunctions and parameter offsets for sc6hook.dll's native calls and recorders (sc6hook_direct_call.txt)
function directCallFile(tag)
  local la = flowLauncher
  if not valid(la) then return false end
  local mgr = la:GetOuter()
  local lines = { "tag " .. (tag or "versus"), string.format("obj lib %X", uido():GetAddress()), string.format("obj la %X", la:GetAddress()),
                  string.format("obj mgr %X", mgr:GetAddress()) }
  local base = "/Script/LuxorGame.LuxUIBattleLauncher:"
  for key, path in pairs({ parse = "/Script/UMGUtil.UMGUtilUIDataObjectLibrary:Parse", setup = base .. "Setup",
      start = base .. "Start", bgm = base .. "SetBGM", vtype = base .. "ChangeBattleVersusType",
      rounds = base .. "ChangeBattleRounds", time = base .. "ChangeBattleTime",
      scene = "/Script/UMGUtil.UIGameFlowManager:ChangeScene", stringify = "/Script/UMGUtil.UMGUtilUIDataObjectLibrary:Stringify",
      stagepath = "/Script/LuxorGame.LuxUIGameContent:GetStagePathByStageCode" }) do
    local fobj = StaticFindObject(path)
    if not valid(fobj) then log("direct: no UFunction " .. path); return false end
    local props = {}
    fobj:ForEachProperty(function(p) props[#props + 1] = p:GetFName():ToString() .. "=" .. p:GetOffset_Internal() .. ":0" end)
    lines[#lines + 1] = string.format("fn %s %X %s", key, fobj:GetAddress(), table.concat(props, ","))
  end
  local f2 = io.open(MOD_DIR .. "sc6hook_direct_call.txt", "w")
  f2:write(table.concat(lines, "\n") .. "\n"); f2:close()
  return true
end

local function directMatch()
  if not valid(flowLauncher) then flowLauncher = FindFirstOf("LuxUIBattleLauncher") end
  local la = flowLauncher
  if not valid(la) then return end
  local name = sceneName(la:GetOuter())
  if not padHooksDone then
    -- pad-assignment recording (bool/int arguments only, so nothing runs inside the calls but a log line)
    padHooksDone = true
    local okc, cls = pcall(function() return la:GetOuter():GetClass():GetFullName() end)
    local cpath = okc and cls and cls:match("^%S+%s+(.+)$")
    for _, fn in ipairs({ "ConnectController", "CheckConnectController", "EnableUIForConnectController", "OnPadAssigned_L",
        "OnPadAssigned_R", "ResetConnectController", "OnPadCheck" }) do
      if cpath then
        local ok, err = pcall(RegisterHook, cpath .. ":" .. fn, function(ctx, ...)
          local parts = {}
          for _, p in ipairs({ ... }) do local okv, v = pcall(function() return p:get() end); parts[#parts + 1] = okv and tostring(v) or "?" end
          local mgr = ctx:get()
          local okf, ids = pcall(function() return string.format(" [L id %d conn %s | R id %d conn %s]", mgr.AssignControllerID_L,
            tostring(mgr.bConnectController_L), mgr.AssignControllerID_R, tostring(mgr.bConnectController_R)) end)
          log("PAD " .. fn .. "(" .. table.concat(parts, ", ") .. ")" .. (okf and ids or ""))
        end)
        if not ok then log("could not hook " .. fn .. ": " .. tostring(err)) end
      end
    end
  end
  -- current UI scene for the launcher (bridge): written atomically; tried again while another program has the file open
  if name ~= sceneWritten then
    local f = MOD_DIR .. "sc6probe_scene.txt"
    local fs = io.open(f .. ".tmp", "w")
    if fs then fs:write(name); fs:close(); os.remove(f); if os.rename(f .. ".tmp", f) then sceneWritten = name end end
  end
  if name ~= lastScene then
    lastScene = name; sceneSince = os.time(); log("SCENE now " .. name)
    local creator = name:find("^Creation") ~= nil   -- its menus and its Mock Battle
    -- the fighter setups its Edit made are no match being picked: the loading-time override waits for the next one
    if inCreator and not creator then cpsCount = 0 end
    inCreator = creator
    -- the game's OWN Versus setup scene (not a launcher direct start: Random Stage / Character Selection / Select Stage
    -- from the after-battle menu, or offline Versus) leaves a stage choice behind that later launcher battles load part
    -- of their stage from: tell the launcher, which restarts the game before the next launcher match
    if name:find("^VersusBattleSetupScene_C") and not (directWanted and not directDone and not directBattle) then
      local fd = io.open(MOD_DIR .. "sc6probe_stage_dirty.txt", "w")
      if fd then fd:write("dirty\n"); fd:close() end
      log("stage state: the game's own setup scene ran - the launcher restarts the game before its next match")
    end
    if not directWanted and name:find("^MainMenuScene_C") then directCallFile() end   -- fresh addresses for the DLL's recorders
    if name:find("^MainMenuScene_C") then      -- where does the "GameFlow" scene/transition table live?
      for _, p in ipairs({ "/Game/UI/GameFlow/GameFlow.GameFlow", "/Game/UI/GameFlow/GameFlow", "/Game/UI/GameFlow/DT_GameFlow.DT_GameFlow",
          "/Game/UI/Data/GameFlow.GameFlow", "/Game/UI/GameFlow/GameFlowData.GameFlowData" }) do
        local ok, o = pcall(StaticFindObject, p)
        log("gameflow probe " .. p .. ": " .. ((ok and valid(o)) and o:GetFullName() or "none"))
      end
      local ok, ts = pcall(function() return la:GetOuter().TransitionManager:GetFullName() end)
      log("gameflow probe TransitionManager: " .. tostring(ok and ts or "?"))
    end
  end
  local lname = name:lower()
  -- a game that is already running: the bridge drops sc6probe_direct.txt for each match; pick it up whenever the game
  -- is idle on the title or main menu (checked once a second), reset the per-match state and run the match from there.
  -- Rematch: on a Versus battle / setup scene (after a match) it first leaves to the main menu (directLeave).
  local onVersus = lname:find("versusbattle") ~= nil or lname:find("trainingbattle") ~= nil
  if (directDone or directBattle) and (lname:find("title") or lname:find("mainmenu") or onVersus) and os.time() ~= directIdleCheck then
    directIdleCheck = os.time()
    -- sc6probe_menu.txt (launcher, after a silent portrait capture): back to the main menu and park there
    if onVersus and readAll(MOD_DIR .. "sc6probe_menu.txt") ~= nil then
      os.remove(MOD_DIR .. "sc6probe_menu.txt")
      directPark, directLeave, directDone, directLeaveAsks = true, true, false, nil
      sceneSince = os.time() - 2
      local reset = package.loadlib(MOD_DIR .. "sc6hook.dll", "sc6hook_direct_reset")
      if reset then reset() end
      log("direct: back to the main menu requested on " .. name)
    end
    local wantTraining = readAll(MOD_DIR .. "sc6probe_training.txt") ~= nil
    if wantTraining then os.remove(MOD_DIR .. "sc6probe_training.txt") end
    local wantPractice = readAll(MOD_DIR .. "sc6probe_practice.txt") ~= nil
    if wantPractice then
      os.remove(MOD_DIR .. "sc6probe_practice.txt"); wantTraining = true
      -- the DLL's Setup reads direct_versus.json: put the Training setup there (the bridge writes a fresh Versus one
      -- before every match)
      local js = readAll(MOD_DIR .. "direct_training.json")
      local fj = js and io.open(MOD_DIR .. "direct_versus.json", "w")
      if fj then fj:write(js); fj:close() else log("direct: direct_training.json missing") end
    end
    directPractice = wantPractice or nil
    local wantCreation = readAll(MOD_DIR .. "sc6probe_creation.txt") ~= nil
    if wantCreation then os.remove(MOD_DIR .. "sc6probe_creation.txt") end
    if wantCreation or wantTraining or readAll(MOD_DIR .. "sc6probe_direct.txt") ~= nil then
      os.remove(MOD_DIR .. "sc6probe_direct.txt")
      directMode = (wantCreation and "creation") or (wantTraining and "training") or nil
      directWanted, directDone = true, false
      directAsked, directPads, directStarted, directLoaded, directBattle, directPress, directPresses, directCodes, directLeaveAsks = nil, nil, nil, nil, nil, nil, nil, nil, nil
      sceneSince = os.time() - 2
      directLeave = onVersus or nil
      local reset = package.loadlib(MOD_DIR .. "sc6hook.dll", "sc6hook_direct_reset")
      if reset then reset() end
      local what = { creation = " - opening Character Creation", training = " - opening Training mode" }
      log("direct: " .. (directMode or "match") .. " request on " .. name .. (what[directMode or ""] or " - starting a Versus match"))
    end
  end
  -- the launcher's battle is over once the game leaves the battle scene by itself (e.g. its own Main Menu): never run the
  -- finished match's start again from the main menu (sc6probe_menu.txt parks instead, directPark)
  if directBattle and not directDone and not directPark and not onVersus then
    directDone = true
    log("direct: the launcher's battle is over (" .. name .. ")")
  end
  if directDone then return end
  -- The launcher can't run before the main menu: calling it at the boot logos (05:48) or on the title scene (05:51)
  -- crashed the game (the title press loads save data / game content). So: press START at the title through
  -- sc6hook's virtual pad (sc6hook_pad.txt), then start the launcher from the main menu.
  directTick = directTick + 1
  if lname:find("title") then
    -- START as soon as the title takes it: a press every second (was every 4 s after a 2 s wait, 2026-11-25: the title
    -- took 14 s); only the first one waits for the virtual pad to be seen as connected
    if directTick - directPressTick >= 2 and (directPresses or 0) < 40 then
      directPressTick, directPresses = directTick, (directPresses or 0) + 1
      local f = io.open(MOD_DIR .. "sc6hook_pad.txt", "w")
      if f then f:write(string.format("seq=%d on\nwait %d\n0 START 120\n", 1800000000 + directPresses, directPresses == 1 and 600 or 50)); f:close() end
      if directPresses <= 3 or directPresses % 10 == 0 then log("direct: START at the title (try " .. directPresses .. ")") end
    end
    return
  end
  -- Scene table (dumped at boot from UIGameFlowManager:CompleteToGetInitialGameSceneDataOnInitialize, _lab/gameflow.json.txt):
  -- mainmenu --"versus"--> versus_setup (VersusBattleSetupScene_C) --"battle"--> versus_battle. Calls that take a
  -- FUIDataObject (Parse/Setup, ChangeScene) are made natively by sc6hook.dll through ProcessEvent (Lua marshalling of
  -- that struct crashed the game, 05:53); Start (a delegate only) is called from Lua with the setup scene's own
  -- callback, LoadedBattleResource, which is what moves versus_setup on to the battle.
  local function directCall(export, tag)
    if not directCallFile(tag) then return false end
    local call, err = package.loadlib(MOD_DIR .. "sc6hook.dll", export)
    if not call then log("direct: loadlib " .. export .. " failed: " .. tostring(err)); return false end
    call()
    return true
  end
  if lname:find("advertise") then
    -- boot logos / notices (12.6 s): the scene table's advertise --"title"--> title transition, natively, when allowed
    if not directLogoSkip then directLogoSkip = true; log("direct: skipping the boot logos - ChangeScene(title) when allowed") end
    -- (asking for "mainmenu" here lands on the title anyway, which moves on by itself after its ~15 s of loading,
    -- 2026-11-25: the title wait is the game's load time, not ours)
    directCall("sc6hook_direct_scene", "title")
    return
  end
  if directLeave then
    -- versus_battle / versus_setup --"mainmenu"--> mainmenu (scene table), natively, retried until the gate opens;
    -- the main-menu step below then runs the new match as usual
    if lname:find("mainmenu") then directLeave = nil; sceneSince = os.time() - 1
    else
      if os.time() - sceneSince < 1 then return end
      directLeaveAsks = (directLeaveAsks or 0) + 1
      if directLeaveAsks == 1 then log("direct: rematch - ChangeScene(mainmenu) from " .. name) end
      if directLeaveAsks > 60 then log("direct: could not leave " .. name .. " (30 s)"); directDone = true; directLeave = nil; return end
      directCall("sc6hook_direct_scene", "mainmenu")
      return
    end
  end
  if lname:find("mainmenu") and directPark then
    directPark, directDone = nil, true
    local f = io.open(MOD_DIR .. "sc6hook_pad.txt", "w")
    if f then f:write("seq=1800000098 off\n"); f:close() end          -- real controllers back
    log("direct: parked on the main menu")
    return
  end
  if lname:find("mainmenu") then
    -- retried every 0.5 s while the main menu is up: the DLL calls ChangeScene once, when the flow manager's
    -- "scene change allowed" gate (mgr+0xFA) is open (it was still closed 1 s after the menu appeared, 10:13)
    if os.time() - sceneSince < 1 then return end
    directAsked = (directAsked or 0) + 1
    if directAsked > 40 then log("direct: scene change never allowed on the main menu (20 s)"); directDone = true; return end
    local f = io.open(MOD_DIR .. "sc6hook_pad.txt", "w")
    if f then f:write("seq=1800000099 off\n"); f:close() end          -- real controllers back
    if directAsked == 1 then log("direct: main menu: ChangeScene(" .. (directMode or "versus") .. ") when allowed") end
    -- native ChangeScene faulted with an unbound OnPreUIChangeScene callback (06:25, 06:26): the game executes it
    -- unchecked. Bind it to the flow manager's own no-op handler "Empty", as the game's Blueprints do.
    -- (a Lua ChangeScene call crashed inside UE4SS's struct marshalling, 06:29) -> the DLL builds the callback natively
    if not directCall("sc6hook_direct_scene", directMode) then directDone = true end
    return
  end
  if directMode == "creation" and name:find("^CreationScene_C") then
    -- the game's own Character Creation is up: the player's controller drives it from here
    directMode, directDone = nil, true
    log("direct: Character Creation open")
    return
  end
  if directMode == "training" and not directPractice and name:find("^TrainingBattleSetupScene_C") then
    -- the game's own training character select is up: the player's controller drives it from here
    directMode, directDone = nil, true
    log("direct: Training mode open")
    return
  end
  if isSetupScene(name) and directStarted then
    -- after Start: the launcher finishes its load jobs and calls the scene's LoadedBattleResource, which goes to
    -- versus_battle. Poll the job queue (and unblock a dropped stage-preload callback) through the DLL.
    directCall("sc6hook_direct_status")
    -- the jobs finish and the callback runs, but the scene stays on character select (11:02): once loaded, take the
    -- scene table's versus_setup --"battle"--> versus_battle transition natively
    if readAll(MOD_DIR .. "sc6hook_direct_state.txt") == "loaded" then
      directLoaded = directLoaded or os.time()
      if os.time() - directLoaded >= 1 and not directBattle then
        directBattle = true
        log("direct: battle resources loaded - ChangeScene(battle)")
        directCall("sc6hook_direct_scene", "battle")
      end
    end
    return
  end
  if not isSetupScene(name) or os.time() - sceneSince < 1 then return end
  if not directPads then
    -- what the two "Press START on the controller you wish to use" prompts end in (recorded 10:24): controller 0 on
    -- the left side, 1 on the right. Without it the battle crashed while loading, in the player-input code.
    directPads = os.time()
    local mgr = la:GetOuter()
    local okl, el = pcall(function() mgr:OnPadAssigned_L(true, 0, 0) end)
    local okr, er = pcall(function() mgr:OnPadAssigned_R(true, 1, 0) end)
    log("direct: pads assigned L " .. (okl and "ok" or tostring(el)) .. ", R " .. (okr and "ok" or tostring(er)))
    return
  end
  if os.time() - directPads < 1 then return end
  if os.time() - directPads < 3 then return end              -- let the scene's own loads settle
  -- the HUD names come from the setting's CharaCode (the fighters themselves from override.txt): put the overridden
  -- fighters' codes (ULuxUIGameContent.GetCharaCodeByFightStyle) into direct_versus.json before Setup reads it
  if not directCodes then
    directCodes = true
    local o, js = readOverride(), readAll(MOD_DIR .. "direct_versus.json")
    if o and js then
      local codes, n = { codeForStyle(o.left), codeForStyle(o.right) }, 0
      js = js:gsub('("CharaCode"%s*:%s*")(%w*)(")', function(a, old, b)
        n = n + 1
        local c = codes[n]
        return (c and c:match("^%w+$")) and (a .. c .. b) or nil
      end)
      local f = io.open(MOD_DIR .. "direct_versus.json", "w")
      if f then f:write(js); f:close() end
      log(string.format("direct: CharaCode left %s right %s (styles %s/%s)", tostring(codes[1]), tostring(codes[2]), tostring(o.left), tostring(o.right)))
    end
  end
  -- Setup + Start (natively); the DLL starts only when the launcher and the UI load manager are idle and reports
  -- "wait" / "started" in sc6hook_direct_state.txt
  directCall("sc6hook_direct")
  if readAll(MOD_DIR .. "sc6hook_direct_state.txt") ~= "started" then return end
  directStarted = os.time()
  local fpad = io.open(MOD_DIR .. "sc6hook_pad.txt", "w")
  if fpad then fpad:write("seq=1800000099 off\n"); fpad:close() end
  log("direct: versus setup scene: Setup + Start done")
end
if directWanted then log("direct: sc6probe_direct.txt present - will start a Versus match from the title scene") end
gameLoop(500, function() local ok, err = pcall(directMatch); if not ok then directDone = true; log("direct/scene error: " .. tostring(err)) end end)

-- Direct start: the shared seed. The menu flow's loading poll (overrideLoadingSetups) only runs after character
-- select (cpsCount > 0), which a direct start skips, so the game kept its own fresh RandomSeed and the two PCs fought
-- with different RNG (2026-11-26 two-PC test: seed=-1402954510, want 1637091693 -> desync, each PC saw itself win).
-- From the match request until the battle manager exists, keep override.txt's seed on the game's battle setup
-- (launcher Setup() rewrites BattleRule, so this repeats every 100 ms after it too).
gameLoop(100, function()
  if not directWanted or directDone or directMode or battleManager() then return end
  local o = readOverride()
  if not o or not o.seed then return end
  local ok, err = pcall(function()
    local seen = {}
    local function put(bs, where)
      if not valid(bs) or seen[bs:GetAddress()] then return end
      seen[bs:GetAddress()] = true
      local cur = safe(function() return bs.BattleRule.RandomSeed end)
      if cur ~= o.seed then
        local okw = pcall(function() bs.BattleRule.RandomSeed = o.seed end)
        log(string.format("direct: seed %s -> %d on %s (%s, %s)", tostring(cur), o.seed, bs:GetFName():ToString(), where, okw and "ok" or "FAILED"))
      end
    end
    put(getStableSetup(), "stable")   -- only this object: polling setups the game is still building crashed (MODLOG 11-23)
  end)
  if not ok then log("direct: seed poll error: " .. tostring(err)) end
end)

-- sc6probe_shot.txt (launcher portrait capture, only after the player agreed): the game takes its own screenshot with
-- UE4's "shot showui" console command. It contains only the game's rendered frame (UI included) - no other window,
-- overlay or desktop - and goes to Saved/Screenshots, where the bridge cuts the portraits out and deletes it.
gameLoop(500, function()
  if not readAll(MOD_DIR .. "sc6probe_shot.txt") then return end
  os.remove(MOD_DIR .. "sc6probe_shot.txt")
  local ok, err = pcall(function()
    local ksl = StaticFindObject("/Script/Engine.Default__KismetSystemLibrary")
    local pc = FindFirstOf("PlayerController")
    if not valid(ksl) or not valid(pc) then error("no KismetSystemLibrary / PlayerController") end
    ksl:ExecuteConsoleCommand(pc, "shot showui", pc)
  end)
  log("portraits: game screenshot " .. (ok and "requested (scene " .. tostring(lastScene) .. ")" or ("failed: " .. tostring(err))))
end)

-- ---------- HDR output: sc6probe_hdr.txt from the launcher; nothing happens without that file ----------
local hdr = (function()
  -- HDR output (design docs/design/specs/2026-12-18-hdr-output-design.md), on the game thread. In main.lua itself:
  -- the installer and the launcher's version guard ship only main.lua.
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
  function M.on() return grade ~= nil end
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
            if not console("r.HDR.Display.ColorGamut 2") then return end   -- BT.2020; 0 shifts the hues (orange to red, blue to teal)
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
end)()
local function hdrConsole(cmd)
  local ksl = StaticFindObject("/Script/Engine.Default__KismetSystemLibrary")
  local pc = FindFirstOf("PlayerController")
  if not valid(ksl) or not valid(pc) then return false end
  ksl:ExecuteConsoleCommand(pc, cmd, pc)
  return true
end
gameLoop(500, function() local ok, err = pcall(hdr.poll, MOD_DIR, hdrConsole); if not ok then log("hdr: poll error " .. tostring(err)) end end)
-- Graphics (launcher Options > Game). sc6probe_gfx.txt holds "key value" lines: blur 0|1, aa default|steady,
-- scale 100|125|150|175|200, filter default|trilinear|2|4|8|16 (r.MaxAnisotropy; the engine's samplers follow it at once;
-- default only undoes our own, to the game's value at its texture quality); no file, unknown lines or values = the game's own look. Each key is applied when it changes.
-- blur: r.DepthOfFieldQuality 0 (the game rewrites the camera's far blur every frame, so that value can't be held); 2,
-- the Epic default, only undoes our own 0. aa steady: 16 TAA samples, 0.02 current-frame weight (owner 2026-12-18: less
-- shimmer, no ghosting, 60 fps); default = the engine's 8 / 0.04, only to undo it. scale: r.ScreenPercentage; 100 only
-- undoes our own.
local gfxApplied = {}
local GFX = {
  blur = function(v, was)
    if v == "0" then return { "r.DepthOfFieldQuality 0" } end
    if v == "1" then return was == "0" and { "r.DepthOfFieldQuality 2" } or {} end
  end,
  aa = function(v, was)
    if v == "steady" then return { "r.TemporalAASamples 16", "r.TemporalAACurrentFrameWeight 0.02" } end
    if v == "default" then return was == "steady" and { "r.TemporalAASamples 8", "r.TemporalAACurrentFrameWeight 0.04" } or {} end
  end,
  scale = function(v, was)
    if v == "100" then return was and was ~= "100" and { "r.ScreenPercentage 100" } or {} end   -- untouched: a player's own sg.ResolutionQuality stays
    if v == "125" or v == "150" or v == "175" or v == "200" then return { "r.ScreenPercentage " .. v } end
  end,
  filter = function(v, was)
    if v == "default" then
      if not was or was == "default" then return {} end
      local q = safe(function() return FindFirstOf("GameUserSettings"):GetTextureQuality() end)
      if type(q) ~= "number" then q = 3 end
      return { "r.MaxAnisotropy " .. ({ 0, 2, 4, 8 })[math.max(0, math.min(3, math.floor(q))) + 1] }   -- BaseScalability.ini, TextureQuality 0-3
    end
    if v == "trilinear" then return { "r.MaxAnisotropy 0" } end
    if v == "2" or v == "4" or v == "8" or v == "16" then return { "r.MaxAnisotropy " .. v } end
  end,
}
gameLoop(1000, function()
  local ok, err = pcall(function()
    local t = readAll(MOD_DIR .. "sc6probe_gfx.txt")
    if not t then return end
    for k, v in t:gmatch("(%a+)%s+(%S+)") do
      if GFX[k] and gfxApplied[k] ~= v then
        local cmds = GFX[k](v, gfxApplied[k])
        if cmds then
          local done = true
          for _, c in ipairs(cmds) do if not hdrConsole(c) then done = false; break end end
          if done then gfxApplied[k] = v; log("gfx: " .. k .. " " .. v) end
        end
      end
    end
  end)
  if not ok then log("gfx: error " .. tostring(err)) end
end)

-- Lighting (launcher Options > Advanced > Lighting). Lines "soft|contact|distant|ambient|bounce 0|1" in the same sc6probe_gfx.txt; all
-- 0 or missing = nothing is touched, the base game's own lighting. Values: the owner's live tuning, 2026-12-18 (design
-- docs/design/specs/2026-12-18-lighting-options-design.md). Every object's own value is kept before the first
-- change and put back when the switch goes off. Objects are searched only when a switch changes and once
-- after a stage load (new light or volume), never repeatedly in a fight. A changed light needs SetVisibility off/on.
do
  local KEYS = { "soft", "contact", "distant", "ambient", "bounce" }
  local grassOn = false                             -- the stage's grass casts real shadows now (see grass())
  local realGrass = false                           -- it does, through grass() or by the game itself
  local function atLeast(v) return function(own) return math.max(own, v) end end
  local function exactly(v) return function() return v end end
  local CVARS = {                                   -- switch -> { variable, new value from its own }
    soft = { { "r.Shadow.FilterMethod", exactly(1) } },
    contact = { { "r.ContactShadows", exactly(1) } },
    distant = { { "r.Shadow.RadiusThreshold", function(own) return math.min(own, 0.005) end }, { "r.Shadow.CSM.MaxCascades", atLeast(4) },
      { "r.Shadow.MaxResolution", atLeast(4096) }, { "r.Shadow.MaxCSMResolution", atLeast(4096) } },
  }
  local LIGHT = {                                   -- property of the shadow-casting directional lights -> { switch, value }
    LightSourceAngle = { "soft", exactly(1.5) },
    -- 0.03 flickers on thin grass, 0.006 is steady but leaves grass without a shadow: only where the grass casts a real one
    ContactShadowLength = { "contact", function() return realGrass and 0.006 or 0.0105 end },
    DynamicShadowDistanceStationaryLight = { "distant", atLeast(20000) },
    DynamicShadowCascades = { "distant", atLeast(4) },
  }
  local POST = {                                    -- post-process setting -> { switch, value }
    AmbientOcclusionIntensity = { "ambient", function(own) return math.max(own, math.min(1, own * 1.43)) end },
    AmbientOcclusionRadius = { "ambient", function(own) return own * 1.33 end },
    IndirectLightingIntensity = { "bounce", function(own) return own * 1.25 end },
  }
  local on, cvOwn, own, dirtyAt, hooked = {}, {}, {}, nil, false
  local function anyOn() for _, k in ipairs(KEYS) do if on[k] then return true end end return false end
  local function near(a, b) return math.abs(a - b) <= 1e-4 * math.max(1, math.abs(b)) end

  -- The game has no call to read a console variable: its own value is the engine's default, or for the shadow quality
  -- group the game's value at its Quality (index 1 = Low .. 4 = Epic; read from the running game's memory 2026-12-18).
  local DEFAULTS = { ["r.Shadow.FilterMethod"] = 0, ["r.ContactShadows"] = 1 }
  local BY_QUALITY = {
    ["r.Shadow.RadiusThreshold"] = { 0.06, 0.05, 0.04, 0.03 }, ["r.Shadow.CSM.MaxCascades"] = { 1, 1, 4, 10 },
    ["r.Shadow.MaxResolution"] = { 512, 1024, 1024, 2048 }, ["r.Shadow.MaxCSMResolution"] = { 512, 1024, 2048, 2048 },
  }
  local function cvarValue(name)
    if DEFAULTS[name] then return DEFAULTS[name] end
    local q = safe(function() return FindFirstOf("GameUserSettings"):GetShadowQuality() end)
    if type(q) ~= "number" then q = 3 end
    return BY_QUALITY[name][math.max(0, math.min(3, math.floor(q))) + 1]
  end
  local function cvars()                            -- false = the console is not ready: try again
    for k, list in pairs(CVARS) do
      for _, c in ipairs(list) do
        local name = c[1]
        if on[k] and cvOwn[name] == nil then
          local v = cvarValue(name)
          if not hdrConsole(string.format("%s %g", name, c[2](v))) then return false end
          cvOwn[name] = v
        elseif not on[k] and cvOwn[name] ~= nil then
          if not hdrConsole(string.format("%s %g", name, cvOwn[name])) then return false end
          cvOwn[name] = nil
        end
      end
    end
    return true
  end

  local function live(cls)
    local t = {}
    for _, o in ipairs(FindAllOf(cls) or {}) do
      if valid(o) then
        local name = o:GetFullName()
        if not name:find("Default__") then t[#t + 1] = { o = o, key = tostring(o:GetAddress()) .. " " .. name } end
      end
    end
    return t
  end

  -- Snow stage grass ("distant"): its own material fades out by distance to the camera, which hides it from the light, so
  -- it casts no shadow. CamOpacity is the length of that fade (own 400): at 1 the grass casts and keeps its own glow. (The
  -- game's plain masked material also casts, but has no glow: black blades in the shadow of others, owner 2026-12-19.)
  -- The own material is looked up by name to put it back, never kept: a material nothing uses any more is freed by the
  -- engine, and handing it back crashes the game. The mesh itself uses this one, so it lives as long as the grass.
  local SNOW_MAT = "/Game/Stage/STG009/BGBase/Materials/MI_STG009_DrybushA.MI_STG009_DrybushA"
  local function grass()
    local want = on.distant or false
    if not want and not grassOn then return 0 end
    grassOn = false
    local ownMat = StaticFindObject(SNOW_MAT)
    if not valid(ownMat) then return 0 end                           -- another stage
    local n, solid, ownName = 0, nil, ownMat:GetFullName()
    for _, e in ipairs(live("StaticMeshComponent")) do
      local mesh = safe(function() return e.o.StaticMesh:GetFullName() end) or ""
      if mesh:find("STG009_Drygrass[AB]$") then
        local isOwn = safe(function() return e.o:GetMaterial(0):GetFullName() end) == ownName
        if want and isOwn then
          if solid then e.o:SetMaterial(0, solid)
          else
            solid = e.o:CreateDynamicMaterialInstance(0, ownMat)
            solid:SetScalarParameterValue(FName("CamOpacity"), 1)
          end
        elseif not want and not isOwn then e.o:SetMaterial(0, ownMat) end
        if e.o.bCastDynamicShadow ~= want then
          e.o.bCastDynamicShadow = want
          e.o:SetCastShadow(false); e.o:SetCastShadow(true)          -- makes the engine take the flag
        end
        n = n + 1
      end
    end
    grassOn = want and n > 0
    return grassOn and n or 0
  end

  local function pass()
    local seen, lights, posts = {}, 0, 0
    local clumps = grass()                          -- first: the contact shadows' length depends on it
    local suns = live("DirectionalLightComponent")
    realGrass = grassOn                             -- Windswept Plains (STG003) has the game's own shadow copy of its grass
    for _, e in ipairs(suns) do realGrass = realGrass or e.key:find("/Game/Stage/STG003/", 1, true) ~= nil end
    for _, e in ipairs(suns) do
      if e.o.CastShadows then
        seen[e.key] = true; lights = lights + 1
        local b = own[e.key]
        if not b then b = {}; for f in pairs(LIGHT) do b[f] = e.o[f] end; own[e.key] = b end
        local changed = false
        for f, r in pairs(LIGHT) do
          local want = on[r[1]] and r[2](b[f]) or b[f]
          if not near(e.o[f], want) then e.o[f] = want; changed = true end
        end
        if changed and e.o.bVisible then e.o:SetVisibility(false, false); e.o:SetVisibility(true, false) end
      end
    end
    local all = {}
    for _, cls in ipairs({ "PostProcessVolume", "CameraComponent" }) do
      for _, e in ipairs(live(cls)) do
        e.volume = cls == "PostProcessVolume"; e.s = e.volume and e.o.Settings or e.o.PostProcessSettings
        seen[e.key] = true; all[#all + 1] = e
        if not own[e.key] then
          local b = {}
          for f in pairs(POST) do b[f] = { v = e.s[f], on = e.s["bOverride_" .. f] } end
          own[e.key] = b
        end
      end
    end
    for f, r in pairs(POST) do
      -- who decides this setting on the stage: the objects that set it themselves; if none does, its volumes; else the cameras
      local setters, volumes = false, false
      for _, e in ipairs(all) do setters = setters or own[e.key][f].on; volumes = volumes or e.volume end
      for _, e in ipairs(all) do
        local b, take = own[e.key][f], nil
        if setters then take = b.on elseif volumes then take = e.volume else take = true end
        local use = on[r[1]] and take
        local want, flag = use and r[2](b.v) or b.v, use and true or b.on
        if not near(e.s[f], want) then e.s[f] = want end
        if e.s["bOverride_" .. f] ~= flag then e.s["bOverride_" .. f] = flag end
      end
    end
    for k in pairs(own) do if not seen[k] then own[k] = nil end end   -- gone with its stage
    if not anyOn() then own = {} end
    return lights, #all, clumps
  end

  local function watchNew()
    if hooked then return end
    hooked = true
    for _, cls in ipairs({ "/Script/Engine.DirectionalLightComponent", "/Script/Engine.PostProcessVolume" }) do
      pcall(NotifyOnNewObject, cls, function() if anyOn() then dirtyAt = os.time() + 2 end end)
    end
  end
  local cvPending, lastError = false, nil
  gameLoop(1000, function()
    local ok, err = pcall(function()
      local t = readAll(MOD_DIR .. "sc6probe_gfx.txt")
      if t then
        local changed = false
        for _, k in ipairs(KEYS) do
          local v = ("\n" .. t):match("\n" .. k .. " ([01])")
          if v and (v == "1") ~= (on[k] or false) then on[k] = v == "1"; changed = true end
        end
        if changed then watchNew(); cvPending = true; dirtyAt = os.time() end
      end
      if cvPending and cvars() then cvPending = false end
      if dirtyAt and os.time() >= dirtyAt then
        dirtyAt = nil
        local lights, posts, clumps = pass()
        local s = {}
        for _, k in ipairs(KEYS) do s[#s + 1] = k .. (on[k] and " on" or " off") end
        log("light: " .. table.concat(s, ", ") .. " - " .. lights .. " lights, " .. posts .. " post-process"
          .. (clumps > 0 and (", " .. clumps .. " grass") or ""))
      end
    end)
    if not ok and tostring(err) ~= lastError then lastError = tostring(err); log("light: error " .. lastError) end
  end)
end

-- Brightness and lighter shadows (launcher: the screen setup, Options > Advanced > Lighting): "bright 40-130" (100 = the game's own) and
-- "shade 0-100" in sc6probe_gfx.txt, for the picture without HDR only (HDR has a
-- colour grade of its own above). Less contrast in the dark parts of the picture, through the engine's own grading of every
-- PostProcessVolume and camera; 0 (bright: 100) puts back what each had. Looks only, this PC only.
do
  local want, used, wantGain, gain, own, dirtyAt, hooked, lastError = 0, 0, 100, 100, {}, nil, false, nil
  local function on() return used > 0 or gain ~= 100 end
  local function pass()
    local seen, n = {}, 0
    for _, cls in ipairs({ "PostProcessVolume", "CameraComponent" }) do
      for _, o in ipairs(FindAllOf(cls) or {}) do
        local name = valid(o) and o:GetFullName() or "Default__"
        if not name:find("Default__", 1, true) then
          local key = tostring(o:GetAddress()) .. " " .. name; seen[key] = true
          if on() or own[key] then
            local s = cls == "PostProcessVolume" and o.Settings or o.PostProcessSettings
            local v, g = s.ColorContrastShadows, s.ColorGain
            own[key] = own[key] or { x = v.X, y = v.Y, z = v.Z, w = v.W, on = s.bOverride_ColorContrastShadows, max = s.ColorCorrectionShadowsMax, maxOn = s.bOverride_ColorCorrectionShadowsMax,
              gx = g.X, gy = g.Y, gz = g.Z, gw = g.W, gainOn = s.bOverride_ColorGain }
            local w = own[key]
            if gain ~= 100 then
              local m = w.gainOn and w or { gx = 1, gy = 1, gz = 1, gw = 1 }
              g.X, g.Y, g.Z, g.W = m.gx, m.gy, m.gz, m.gw * gain / 100; s.bOverride_ColorGain = true
            else
              g.X, g.Y, g.Z, g.W = w.gx, w.gy, w.gz, w.gw; s.bOverride_ColorGain = w.gainOn
            end
            if used > 0 then
              v.X, v.Y, v.Z, v.W = 1, 1, 1, 1 - 0.3 * used / 100; s.bOverride_ColorContrastShadows = true
              s.ColorCorrectionShadowsMax = 0.25; s.bOverride_ColorCorrectionShadowsMax = true
            else
              v.X, v.Y, v.Z, v.W = w.x, w.y, w.z, w.w; s.bOverride_ColorContrastShadows = w.on
              s.ColorCorrectionShadowsMax = w.max; s.bOverride_ColorCorrectionShadowsMax = w.maxOn
            end
            n = n + 1
          end
        end
      end
    end
    if on() then for k in pairs(own) do if not seen[k] then own[k] = nil end end else own = {} end
    log(string.format("picture: brightness %d%%, lighter shadows %d%%, %d objects", gain, used, n))
  end
  gameLoop(500, function()
    local ok, err = pcall(function()
      local t = readAll(MOD_DIR .. "sc6probe_gfx.txt")
      local v = t and ("\n" .. t):match("\nshade (%d+)")
      if v then want = math.min(100, tonumber(v)) end
      local b = t and ("\n" .. t):match("\nbright (%d+)")
      if b then wantGain = math.max(40, math.min(130, tonumber(b))) end
      local now, nowGain = hdr.on() and 0 or want, hdr.on() and 100 or wantGain
      if now ~= used or nowGain ~= gain then
        used = now; gain = nowGain; dirtyAt = os.time()
        if not hooked then
          hooked = true
          for _, cls in ipairs({ "/Script/Engine.PostProcessVolume", "/Script/Engine.CameraComponent" }) do
            pcall(NotifyOnNewObject, cls, function() if on() then dirtyAt = os.time() + 2 end end)
          end
        end
      end
      if dirtyAt and os.time() >= dirtyAt then dirtyAt = nil; pass() end
    end)
    if not ok and tostring(err) ~= lastError then lastError = tostring(err); log("picture: error " .. lastError) end
  end)
end

-- Fighter lighting per stage (launcher Options > Advanced > Lighting): "fit <stage code> <fighter lights %> <stage light %> [tint]" in
-- sc6probe_gfx.txt. A stage lights its fighters with directional lights of their own (lighting channel 1 only) beside its
-- real light (channel 0, casts shadows), which reaches them too but is drowned out on dark stages. Only the Intensity is
-- set, from the game's own number each time; stages without a line are left alone or put back. Looks only, this PC only.
-- tint = the fighter lights take the stage's colours (TINT, chosen from pictures): the strongest light of a set the first; the
-- others the floor's colour, turned to shine up like light thrown back by the ground (UP times as strong: from below it reaches
-- little). A stage has one set per time of day or round. Each Intensity is evened out for its colour. The game's lights are
-- Stationary, which ignores a rotation: they are made movable first, and put back with the game's own direction.
-- Firelight on Astral Chaos (same tab): "fire 0|1". The stage's real light already shines from the giant eye, in pale beige:
-- it turns fire orange and stronger, and one of the two blue fighter lights turns with it. x = times the game's own
-- Intensity, most = the highest share of the fighter lights slider; the slider can still make the fighters darker.
do
  local FIRE = { MainLight = { x = 10 / 3, r = 255, g = 88, b = 14 }, CharaLight01 = { most = 0.75 }, CharaLight03 = { r = 255, g = 95, b = 30 } }
  local TINT = {
    STG001 = { { 255, 222, 235 }, { 244, 228, 250 } },
    STG002 = { { 255, 190, 120 }, { 230, 240, 215 } },
    STG003 = { { 255, 235, 185 }, { 255, 240, 165 } },
    STG005 = { { 150, 240, 165 }, { 195, 240, 170 } },
    STG006 = { { 255, 225, 185 }, { 255, 243, 220 } },
    STG008 = { { 130, 165, 255 }, { 200, 220, 255 } },
    STG009 = { { 205, 225, 255 }, { 255, 248, 245 } },
    STG010 = { { 255, 205, 150 }, { 255, 220, 185 } },
    STG011 = { { 110, 165, 255 }, { 145, 200, 255 } },
    STG012 = { { 255, 222, 190 }, { 248, 250, 228 } },
    STG013 = { { 255, 238, 205 }, { 240, 228, 195 } }, STG013_Eve = { { 255, 196, 130 }, { 255, 214, 165 } }, STG013_Ngt = { { 130, 180, 245 }, { 170, 205, 255 } },
    STG014 = { { 150, 225, 240 }, { 215, 240, 250 } },
    STG015 = { { 255, 250, 225 }, { 222, 250, 155 } },
    STG016 = { { 255, 225, 190 }, { 255, 236, 200 } },
    STG017 = { { 255, 220, 150 }, { 255, 223, 165 } },
    STG018 = { { 175, 190, 235 }, { 228, 233, 255 } },
    STG006_R = { { 255, 165, 95 }, { 200, 220, 255 } },
    STG011_R = { { 140, 205, 190 }, { 225, 250, 220 } },
    STG015_R = { { 225, 235, 235 }, { 250, 252, 248 } },
    STG001_V = { { 255, 175, 100 }, { 255, 212, 165 } },
    STG006_V = { { 255, 175, 95 }, { 255, 198, 145 } },
    STG011_R_V = { { 255, 235, 160 }, { 255, 243, 160 } },
    STG017_V = { { 130, 185, 240 }, { 248, 250, 235 } },
  }
  local UP, PITCH = 2, 65
  local function lin(v) v = v / 255; return v <= 0.04045 and v / 12.92 or ((v + 0.055) / 1.055) ^ 2.4 end
  local function lum(r, g, b) return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) end
  local want, fire, own, dirtyAt, hooked, lastError = "", false, {}, nil, false, nil
  local function stageCode()
    local l = FindFirstOf("LuxUIBattleLauncher")
    if not valid(l) then return nil end
    local s = l:GetBattleStageCode()
    return type(s) == "string" and s or safe(function() return s:ToString() end)
  end
  local function pass()
    local code = stageCode()
    local f, g, tint = 100, 100, nil
    for c, a, b, more in want:gmatch("fit (%S+) (%d+) (%d+)([^\n]*)") do if c == code then f, g = tonumber(a), tonumber(b); tint = more:find("tint", 1, true) and TINT[c] or nil end end
    local function tintOf(name) return code == "STG013" and TINT[code .. (name:match("STG013_Lighting(_%a%a%a)") or "")] or tint end   -- its evening and night
    local lit = fire and code == "STG004"
    local seen, n, m = {}, 0, 0
    local first = {}                                                      -- set of lights -> its strongest fighter light
    local function setOf(name) return (name:match("^(.-):PersistentLevel") or "") .. (name:match("_(R%d)[_%.]") or "") end
    if tint then
      for _, o in ipairs(FindAllOf("DirectionalLightComponent") or {}) do
        local name = valid(o) and o:GetFullName() or ""
        if name:find("/Stage/STG", 1, true) and o.LightingChannels.bChannel1 and not o.LightingChannels.bChannel0 then
          local w, set = own[tostring(o:GetAddress()) .. " " .. name], setOf(name); local i, was = w and w.i or o.Intensity, first[set]
          if not was or i > was.i or (i == was.i and name < was.name) then first[set] = { i = i, name = name } end
        end
      end
    end
    for _, o in ipairs(FindAllOf("DirectionalLightComponent") or {}) do
      local name = valid(o) and o:GetFullName() or ""
      if name:find("/Stage/STG", 1, true) then
        local key = tostring(o:GetAddress()) .. " " .. name; seen[key] = true
        local ch, p = o.LightingChannels, nil
        if ch.bChannel1 and not ch.bChannel0 then p = f; n = n + 1 elseif ch.bChannel0 and o.CastShadows then p = g; m = m + 1 end
        local a = lit and FIRE[name:match("PersistentLevel%.([%w_]+)%.") or ""] or nil
        local nr = tint and p and ch.bChannel1 and not ch.bChannel0 and (first[setOf(name)].name == name and 1 or 2) or nil
        local t = nr and tintOf(name)[nr]
        if p and (p ~= 100 or a or t or own[key]) then
          own[key] = own[key] or { i = o.Intensity, r = o.LightColor.R, g = o.LightColor.G, b = o.LightColor.B }
          local w, col = own[key], o.LightColor
          if t then a = { r = t[1], g = t[2], b = t[3], x = lum(w.r, w.g, w.b) / lum(t[1], t[2], t[3]) * (nr == 2 and UP or 1) } end
          local turn = (nr == 2) ~= (w.mob ~= nil)
          if turn and nr == 2 then
            local r = o:K2_GetComponentRotation(); w.mob = o.Mobility; w.rot = { Pitch = r.Pitch, Yaw = r.Yaw, Roll = r.Roll }
            o.Mobility = 2; o:K2_SetWorldRotation({ Pitch = PITCH, Yaw = r.Yaw, Roll = 0 }, false, {}, true)
          elseif turn then
            o:K2_SetWorldRotation(w.rot, false, {}, true); o.Mobility = w.mob; w.mob = nil
          end
          local c = a and a.r and a or w
          local v = w.i * math.min(p / 100, a and a.most or 2) * (a and a.x or 1)
          if turn or math.abs(o.Intensity - v) > 1e-4 or col.R ~= c.r or col.G ~= c.g or col.B ~= c.b then
            o.Intensity = v; col.R = c.r; col.G = c.g; col.B = c.b
            if o.bVisible then o:SetVisibility(false, false); o:SetVisibility(true, false) end
          end
        end
      end
    end
    for k in pairs(own) do if not seen[k] then own[k] = nil end end      -- gone with its stage
    log(string.format("stage light: %s fighters %d%% (%d lights), stage %d%% (%d)%s", tostring(code), f, n, g, m, lit and ", firelight" or tint and ", stage colours" or ""))
  end
  gameLoop(500, function()
    local ok, err = pcall(function()
      local t, l = readAll(MOD_DIR .. "sc6probe_gfx.txt"), {}
      if t then
        for x in ("\n" .. t):gmatch("\n(fit STG[%w_]+ %d+ %d+[^\n]*)") do l[#l + 1] = x end
        local now, burn = table.concat(l, "\n"), ("\n" .. t):match("\nfire ([01])") == "1"
        if now ~= want or burn ~= fire then
          want = now; fire = burn; dirtyAt = os.time()
          if not hooked then hooked = true; pcall(NotifyOnNewObject, "/Script/Engine.DirectionalLightComponent", function() if want ~= "" or fire then dirtyAt = os.time() + 2 end end) end
        end
      end
      if dirtyAt and os.time() >= dirtyAt then dirtyAt = nil; pass() end
    end)
    if not ok and tostring(err) ~= lastError then lastError = tostring(err); log("stage light: error " .. lastError) end
  end)
end

-- Glowing eyes and weapons (launcher Options > Advanced > Lighting): "glow 0|1" in sc6probe_gfx.txt. The fighters' materials have glow
-- colours of their own; three times as bright, the stage's own bloom gives them a soft glow. Always from the game's own
-- colour: a value that is not the one set here last is the game's (another fighter, or changed by the game). Only names and
-- numbers are kept, never a material. Done when the switch changes and once after new fighters load. Looks only, this PC only.
do
  local SOFT = 3
  local GLOW = { "EmissionColor1", "EmissionColor2", "EmissionColor3", "EmissionColor4", "EmissiveColor", "IrisEmission", "EvilIrisEmission", "EvilScleraEmission" }
  local on, dirtyAt, hooked, own, lastError = false, nil, false, {}, nil
  local function same(a, b) return math.abs(a - b) <= 1e-3 * math.max(1, math.abs(b)) end
  local function pass()
    local seen, names, n = {}, {}, 0
    for _, c in ipairs(FindAllOf("SkeletalMeshComponent") or {}) do
      if valid(c) and not c:GetFullName():find("Default__", 1, true) then
        for i = 0, (safe(function() return c:GetNumMaterials() end) or 0) - 1 do
          local m = c:GetMaterial(i)
          if valid(m) then
            local made = safe(function() return m:GetClass():GetFName():ToString() end) == "MaterialInstanceDynamic"
            local name = safe(function() return (made and m.Parent or m):GetFName():ToString() end) or ""
            for _, p in ipairs(GLOW) do
              local v = safe(function() return m:K2_GetVectorParameterValue(FName(p)) end)
              if v and (v.R > 0 or v.G > 0 or v.B > 0) then
                local key = tostring(c:GetAddress()) .. " " .. i .. " " .. name .. " " .. p; local o = own[key]
                if not (o and same(v.R, o.r * o.x) and same(v.G, o.g * o.x) and same(v.B, o.b * o.x)) then o = { r = v.R, g = v.G, b = v.B, x = 1 } end
                local x = on and SOFT or 1
                if o.x ~= x then
                  if not made then m = c:CreateDynamicMaterialInstance(i, m); made = true end
                  if valid(m) then m:SetVectorParameterValue(FName(p), { R = o.r * x, G = o.g * x, B = o.b * x, A = v.A }); o.x = x; n = n + 1; names[name] = true end
                end
                own[key] = o; seen[key] = true
              end
            end
          end
        end
      end
    end
    for k in pairs(own) do if not seen[k] then own[k] = nil end end      -- gone with its fighter
    local l = {}; for k in pairs(names) do l[#l + 1] = k end; table.sort(l)
    log(string.format("glow: %s, %d colours set: %s", on and "on" or "off", n, table.concat(l, " "):sub(1, 400)))
  end
  gameLoop(500, function()
    local ok, err = pcall(function()
      local t = readAll(MOD_DIR .. "sc6probe_gfx.txt")
      local v = t and ("\n" .. t):match("\nglow ([01])")
      if v and (v == "1") ~= on then
        on = v == "1"; dirtyAt = os.time()
        if not hooked then hooked = true; pcall(NotifyOnNewObject, "/Script/LuxorGame.LuxBattleChara", function() if on then dirtyAt = os.time() + 2 end end) end
      end
      if dirtyAt and os.time() >= dirtyAt then dirtyAt = nil; pass() end
    end)
    if not ok and tostring(err) ~= lastError then lastError = tostring(err); log("glow: error " .. lastError) end
  end)
end

-- Faraway Meadow (STG015) always starts on full grass (owner 2026-12-19). The game deals this stage's tiles at random on
-- each load (STG015_InfinitySetting); some start tiles have little or no grass. The tile placed in the map itself is a
-- full one and is always loaded, hidden at the start position when unused, with the same ground as every tile: it is shown
-- on top. The game's own tiles stay as they are, so its layout and its recycling of them are not touched. Looks only.
-- Grass everywhere (owner 2026-12-19): an even carpet of the stage's own big grass patch, enlarged, on a fixed grid around
-- the camera; a patch left behind is moved to a new grid place ahead, so the carpet follows on this endless stage. The
-- tiles' own copies of that grass are hidden: stacked up they cost 5 fps at render scale 200 and flickered in motion. The
-- tiles' other grass loses its draw distance (5000), which made it pop in. Patches are kept by name and looked up when one
-- moves, never as objects: a stage reload frees them, and touching a freed actor crashes the game.
do
  local SPARE = "/Game/DLC/07/Stage/STG015/Maps/STG015.STG015:PersistentLevel.Chip_stg015_00_59"
  local FULL, SPARSE = { "00", "01", "02", "07" }, { "03", "04", "05", "06", "ANIMAL_08", "ANIMAL_09" }
  local function startTile(list)                    -- the number of the tile shown at the start position, if it is in list
    for _, c in ipairs(list) do
      for _, a in ipairs(FindAllOf("Chip_stg015_" .. c .. "_C") or {}) do
        if a:IsValid() and not a.bHidden and not a:GetFullName():find("Default__", 1, true) then
          local p = a:K2_GetActorLocation()
          if math.abs(p.X) < 100 and math.abs(p.Y) < 100 then return c end
        end
      end
    end
  end
  local PATCH = "/Game/DLC/07/Stage/STG015/BGBase/Meshes/STG015_grass1_set.STG015_grass1_set"
  local R, SX, SY = 5000, 1900, 1100                -- carpet radius and grid; patches are about 2140 x 2090, enlarged 1.5
  local patches, free = {}, {}                      -- "i,j" -> the patch actor's name; patches without a place
  local function ownGrass()
    local n = 0
    for _, o in ipairs(FindAllOf("StaticMeshComponent") or {}) do
      if o:IsValid() and o:GetFullName():find("Chip_stg015", 1, true) and o.StaticMesh:IsValid() then
        local m = o.StaticMesh:GetFullName():match("[^/.]+$") or ""
        if m:find("^STG015_grass1") then o:SetVisibility(false, false); n = n + 1
        elseif m:find("^model_grass") then o:SetCullDistance(0); n = n + 1 end
      end
    end
    return n
  end
  local function newPatch(spare)
    local gs, cls = StaticFindObject("/Script/Engine.Default__GameplayStatics"), StaticFindObject("/Script/Engine.StaticMeshActor")
    local mesh, xf = StaticFindObject(PATCH), spare:GetTransform()
    if not valid(mesh) then return nil end
    local a = gs:BeginDeferredActorSpawnFromClass(spare, cls, xf, 1, nil)
    gs:FinishSpawningActor(a, xf)
    a:SetActorEnableCollision(false)
    local c = a.StaticMeshComponent
    c.Mobility = 2; c:SetStaticMesh(mesh); c:SetCastShadow(false)
    a:SetActorScale3D({ X = 1.5, Y = 1.5, Z = 0.7 })
    return a, a:GetFullName():match("%s(.+)$")
  end
  local function carpet(spare)                      -- returns how many patches were placed or moved; nil: a patch is gone
    local cam = FindFirstOf("PlayerCameraManager")
    if not valid(cam) then return 0 end
    local _, first = next(patches)
    if first and not valid(StaticFindObject(first)) then return nil end
    local p = cam:GetCameraLocation()
    local want, n = {}, 0
    for j = math.floor((p.Y - R) / SY), math.ceil((p.Y + R) / SY) do
      for i = math.floor((p.X - R) / SX) - 1, math.ceil((p.X + R) / SX) do
        local x, y = (i + (j % 2) / 2) * SX, j * SY
        if (x - p.X) ^ 2 + (y - p.Y) ^ 2 <= R * R then want[i .. "," .. j] = { x, y, i, j } end
      end
    end
    for k, a in pairs(patches) do if not want[k] then patches[k] = nil; free[#free + 1] = { k, a } end end
    for k, w in pairs(want) do
      if not patches[k] then
        local f = table.remove(free)
        local a, name
        if f then name = f[2]; a = StaticFindObject(name) else a, name = newPatch(spare) end
        if not valid(a) or not name then return nil end    -- gone with a reloaded stage (or no mesh): the caller starts over
        a:K2_SetActorLocation({ X = w[1], Y = w[2], Z = 0 }, false, {}, true)
        a:K2_SetActorRotation({ Pitch = 0, Yaw = ((w[3] + 2 * w[4]) % 2) * 180 + ((w[3] * 7 + w[4] * 3) % 5 - 2) * 8, Roll = 0 }, true)
        patches[k] = name; n = n + 1
      end
    end
    for _, f in ipairs(free) do patches[f[1]] = f[2] end   -- not needed yet: they stay where they are
    free = {}
    return n
  end
  local function reset() patches, free = {}, {} end
  -- Looking for the tile where it does not exist takes 17 ms, a late picture every second: the stage is asked first. Not
  -- before the main menu: a call to the launcher object during the boot logos crashed the game.
  local BOOT = { "^none", "^InitScene", "^AdvertiseScene", "^TitleScene" }
  local function onMeadow()
    if not lastScene or not valid(flowLauncher) then return false end
    for _, b in ipairs(BOOT) do if lastScene:find(b) then return false end end
    local s = flowLauncher:GetBattleStageCode()
    return (type(s) == "string" and s or safe(function() return s:ToString() end)) == "STG015"
  end
  local doneFor, lastError, tries = nil, nil, 0     -- address of the spare tile already dealt with: once per stage load
  gameLoop(1000, function()
    local ok, err = pcall(function()
      if not onMeadow() then doneFor, tries = nil, 0; reset(); return end
      local spare = StaticFindObject(SPARE)
      if not (spare and spare:IsValid()) then doneFor, tries = nil, 0; reset(); return end
      if tries >= 30 then return end                -- no known start tile, or errors: leave this stage load alone
      local id = spare:GetAddress()
      if id == doneFor then
        if not carpet(spare) then doneFor = nil; reset(); tries = tries + 10 end
        return
      end
      tries = tries + 1
      local c = startTile(SPARSE)
      if c then spare:SetActorHiddenInGame(false) else
        c = startTile(FULL)
        if not c then return end                    -- tiles not dealt yet
      end
      doneFor = id; reset()                         -- the last stage load's patches are gone with it
      local own = ownGrass()
      log("meadow: start tile " .. c .. ", " .. own .. " own grass, " .. (carpet(spare) or 0) .. " patches")
    end)
    if not ok then tries = tries + 10 end
    if not ok and tostring(err) ~= lastError then lastError = tostring(err); log("meadow: error " .. lastError) end
  end)
end

-- Pad warm-up: the first pad input of a game run made the game load its controller prompts - a stutter the first time a
-- player switched from the keyboard to the pad (owner 2026-12-18; one virtual right-stick click at the hidden main menu
-- took it away). So once per run, 2 s into the first main menu and when no pad script runs (the file says "off"), the
-- virtual pad clicks the right stick (nothing in menus), then the real controllers are given back.
local warmState, warmAt = 0, 0
gameLoop(500, function()
  local ok, err = pcall(function()
    if warmState == 2 then return end
    local padFile = MOD_DIR .. "sc6hook_pad.txt"
    if warmState == 0 then
      if not (lastScene and lastScene:find("^MainMenuScene") and os.time() - (sceneSince or 0) >= 2) then return end
      local cur = readAll(padFile)
      if cur and not cur:match("^seq=%d+ off") then return end
      local f = io.open(padFile, "w")
      if not f then return end
      f:write("seq=1800000090 on\n0 RS 80\nwait 200\n"); f:close()
      warmState, warmAt = 1, os.time(); log("pad warm-up: right-stick click on the virtual pad")
    elseif os.time() - warmAt >= 2 then
      local cur = readAll(padFile)
      if cur and cur:match("^seq=1800000090 on") then
        local f = io.open(padFile, "w"); if f then f:write("seq=1800000091 off\n"); f:close() end
      end
      warmState = 2
    end
  end)
  if not ok then log("pad warm-up: error " .. tostring(err)); warmState = 2 end
end)

log("probe loaded (game-thread loops: " .. tostring(LoopInGameThreadWithDelay ~= nil) .. "); override " .. (o and string.format("left=%s right=%s seed=%s", tostring(o.left), tostring(o.right), tostring(o.seed)) or "none"))


-- ---------- Rematch: the battle scene's own in-place restart (requested by the launcher's overlay) ----------
-- sc6probe_restart.txt "seed=N" (written by the bridge once both players picked Rematch and the server confirmed it):
-- the agreed seed goes on the battle setup and stays there until the new battle exists (every 100 ms and at the
-- restart steps), then VersusBattleScene_C:RequestRestartBattle() restarts the fight in place (about 3 s, measured
-- 2026-11-26). The game's own after-battle menu is never used: the DLL keeps the controller from the game meanwhile.
local restartPending = nil        -- { seed, at, il = input log of the finished battle }

local function applyRestartSeed(where)
  local p = restartPending
  if not p or not p.seed then return end
  local bs = getStableSetup()
  if not bs then return end
  local cur = safe(function() return bs.BattleRule.RandomSeed end)
  if cur ~= p.seed then
    local ok = pcall(function() bs.BattleRule.RandomSeed = p.seed end)
    log(string.format("restart: seed %s -> %d at %s (%s)", tostring(cur), p.seed, where, ok and "ok" or "FAILED"))
  end
end

gameLoop(250, function()
  local t = readAll(MOD_DIR .. "sc6probe_restart.txt")
  if not t then return end
  os.remove(MOD_DIR .. "sc6probe_restart.txt")
  local ok, err = pcall(function()
    if not tostring(lastScene):find("^VersusBattleScene") then error("not in a battle scene (" .. tostring(lastScene) .. ")") end
    local sc = FindFirstOf("VersusBattleScene_C")
    if not valid(sc) then error("no VersusBattleScene_C") end
    local bm = battleManager()
    restartPending = { seed = tonumber(t:match("seed=(%-?%d+)")), at = os.clock(),
      il = bm and safe(function() return bm.BattleFrameInputLog:GetAddress() end) }
    applyRestartSeed("request")
    sc:RequestRestartBattle()
  end)
  log(ok and ("restart: requested seed=" .. tostring(restartPending and restartPending.seed)) or ("restart: FAILED " .. tostring(err)))
  if not ok then                                               -- the bridge ends the series at once (nobody waits 150 s)
    local f = io.open(MOD_DIR .. "sc6probe_restart_failed.txt", "w")
    if f then f:write(tostring(err), "\n"); f:close() end
  end
end)

gameLoop(100, function()
  local p = restartPending
  if not p then return end
  if not tostring(lastScene):find("^VersusBattleScene") or os.clock() - p.at > 60 then
    log("restart: agreed seed dropped (battle left / no new battle)")
    restartPending = nil
    return
  end
  local bm = battleManager()
  local il = bm and safe(function() return bm.BattleFrameInputLog:GetAddress() end)
  local bs = getStableSetup()
  if il and il ~= p.il and bs and safe(function() return bs.BattleRule.RandomSeed end) == p.seed then
    log(string.format("restart: new battle seed=%s", tostring(p.seed)))
    restartPending = nil
    return
  end
  applyRestartSeed("loading")
end)

local restartHooked = false
gameLoop(1000, function()
  if restartHooked or not tostring(lastScene):find("^VersusBattleScene") then return end
  restartHooked = true                                         -- the battle scene classes are loaded now
  for _, fname in ipairs({ "RequestRestartBattle", "OnReadyToRematchStart", "OnRestart" }) do
    pcall(RegisterHook, "/Game/UI/GameFlow/GameScenes/Battle/BattleScene.BattleScene_C:" .. fname, function()
      pcall(applyRestartSeed, fname)
      if fname == "OnRestart" then log("restart: OnRestart") end
    end)
  end
end)

-- ---------- no pause in online matches ----------
-- An online battle runs on both PCs in lockstep (GGPO): the game's pause menu stops this PC's frames, the opponent
-- stalls and the link drops. While sc6hook_ctl.txt says mode=ggpo (a match) or mode=replay (watching one) and the
-- scene is a Versus battle, the battle scene's own switches are turned off: bAllowControllPauseMenu (Start / Options)
-- and bEnableLongPressPause (long press). A pause menu that opens anyway (a controller unplugged:
-- RequestControllerDisconnectPause) is closed again. Training (TrainingBattleScene_C) and offline Versus keep pausing.
local function netplayMode()
  local s = readAll(MOD_DIR .. "sc6hook_ctl.txt") or ""
  return s:match("^%s*mode=(%a+)") == "ggpo" or s:match("^%s*mode=(%a+)") == "replay"
end
local pauseBlockedOn = nil      -- the full name of the scene the switches were turned off on (wrappers differ per read)
local pauseClosedAt = 0
gameLoop(250, function()
  if not valid(flowLauncher) then return end
  local scene = safe(function() return flowLauncher:GetOuter().CurrentScene end)
  if not valid(scene) then return end
  local name = safe(function() return scene:GetFName():ToString() end) or ""
  if not name:find("^VersusBattleScene_C") then pauseBlockedOn = nil; return end
  local id = safe(function() return scene:GetFullName() end) or name
  local online = netplayMode()
  if online then
    if pauseBlockedOn ~= id then log("no pause: online battle - pause menu off") end
    pauseBlockedOn = id
    pcall(function() scene.bAllowControllPauseMenu = false end)
    pcall(function() scene.bEnableLongPressPause = false end)
    if valid(safe(function() return scene.RefPauseWindow end)) and os.clock() - pauseClosedAt > 0.5 then
      pauseClosedAt = os.clock()
      local ok, err = pcall(function() scene:ClosePauseMenu() end)
      log("no pause: a pause menu opened in an online battle - closed (" .. tostring(ok and "ok" or err) .. ")")
    end
  elseif pauseBlockedOn == id then
    pauseBlockedOn = nil      -- the same scene used offline after the match (the after-battle menu's own Versus)
    pcall(function() scene.bAllowControllPauseMenu = true end)
    pcall(function() scene.bEnableLongPressPause = true end)
    log("no pause: online link off - pause menu back on")
  end
end)

-- ---------- the game's own win / lose graphics off in our matches ----------
-- After an online match the launcher's after-battle menu sits over the winner's pose. The game drew its YOU WIN / YOU LOSE
-- banner (both PCs run a local Versus battle, so it said YOU WIN to both), its win streak icons and its Result screen
-- there too. They are scaled to nothing, not removed (this engine's widgets have no opacity call): their logic, sounds and timing stay as the game made them.
-- The banner and the streaks are HUD widgets, caught when they are made (never an object scan: those crashed UE4SS); the
-- Result screen is the battle scene's RefDisplayResult. The winner's line at the bottom (BPW_Subtitle, one widget the intro
-- lines use too) goes only while the banner exists. Only a battle that was linked (mode=ggpo) counts: watching,
-- Training and offline Versus keep everything.
local WINLOSE = { "^BA_YouWin_C", "^BA_YouLose_C", "^WI_Versus_C" }
local winLoseWidgets = {}        -- live widgets by address: { w = widget, hidden = bool }
pcall(NotifyOnNewObject, "/Script/LuxorGame.LuxHUDUserWidget", function(obj)
  pcall(function()
    local n = obj:GetFName():ToString()
    for _, p in ipairs(WINLOSE) do
      if n:find(p) then winLoseWidgets[#winLoseWidgets + 1] = { w = obj, name = n } end
    end
  end)
end)
local subtitle = nil             -- { w = widget, hidden = bool }
pcall(NotifyOnNewObject, "/Script/UMGUtil.BaseUserWidget", function(obj)
  pcall(function() if obj:GetFName():ToString():find("^BPW_Subtitle_C") then subtitle = { w = obj, hidden = false } end end)
end)
local function shrinkAway(w) return pcall(function() w:SetRenderScale({ X = 0.0, Y = 0.0 }) end) and "ok" or "FAILED" end
local winLoseScene = nil         -- full name of the linked battle's scene
local winLoseResult = nil        -- the Result window already hidden (address)
gameLoop(100, function()
  if not tostring(lastScene):find("^VersusBattleScene") then
    winLoseScene, winLoseResult = nil, nil
    -- the HUD is made while the battle still loads: forget its widgets only back at the main menu
    if #winLoseWidgets > 0 and tostring(lastScene):find("^MainMenu") then winLoseWidgets = {} end
    return
  end
  if not valid(flowLauncher) then return end
  local scene = safe(function() return flowLauncher:GetOuter().CurrentScene end)
  if not valid(scene) then return end
  local id = safe(function() return scene:GetFullName() end)
  if winLoseScene ~= id then
    if not (readAll(MOD_DIR .. "sc6hook_ctl.txt") or ""):find("^%s*mode=ggpo") then return end
    winLoseScene, winLoseResult = id, nil
  end
  local banner = false
  for i = #winLoseWidgets, 1, -1 do
    local e = winLoseWidgets[i]
    if valid(e.w) and e.name:find("^BA_You") then banner = true end
    if not valid(e.w) then table.remove(winLoseWidgets, i)
    elseif not e.hidden then
      e.hidden = true
      log("win/lose: " .. e.name .. " hidden (" .. shrinkAway(e.w) .. ")")
    end
  end
  if subtitle and subtitle.hidden ~= banner and valid(subtitle.w) then
    subtitle.hidden = banner
    local ok = banner and shrinkAway(subtitle.w) or (pcall(function() subtitle.w:SetRenderScale({ X = 1.0, Y = 1.0 }) end) and "ok" or "FAILED")
    log("win/lose: the winner's line " .. (banner and "hidden" or "back") .. " (" .. ok .. ")")
  end
  local r = safe(function() return scene.RefDisplayResult end)
  if valid(r) then
    local a = safe(function() return r:GetAddress() end)
    if a ~= winLoseResult then
      winLoseResult = a
      log("win/lose: the Result screen hidden (" .. shrinkAway(r) .. ")")
    end
  end
end)

-- ---------- Practice menu (the launcher's overlay instead of the game's pause menu) ----------
-- The game's own pause menu in Practice broke things (its Character Select and Main Menu leave the launcher's flow), so
-- the launcher draws its own (bridge/src/practicemenu.js, hook/practice.inc.c) and this part only does what it asks:
--   sc6probe_pm.txt (bridge)      beat=<n>   changes every second while Practice is open; stale 4 s = the game's menu again
--                                 seq=<n>    a new number runs the lines below it, in order:
--     pause 0|1, reset, set <t|1|2|3> <key> <json> (a training setting / a dummy slot's), apply (what "set" changed)
--     open <page> <row name>      the game's own list behind that pause menu row (move list, lessons, controls ...): the
--                                 pause menu opens off screen, the DLL presses Down until that row is lit (the menu
--                                 remembers its row and skips greyed ones), then Enter; it is closed
--                                 again when the list closes (its window is transparent exactly while a list is open)
--     run <page> <row>            the same for a row that acts at once (the instant replay)
--     record, play, erase <slot>  the game's command recorder; pausing stops it, as the game's menu did
--   sc6probe_pmstate.txt (here)   seq=<n> state=idle|opening|list  m1= m2= (the dummy's actions)  replay=0|1
do
  local FP, SP = MOD_DIR .. "sc6probe_pm.txt", MOD_DIR .. "sc6probe_pmstate.txt"
  local DLL = MOD_DIR .. "sc6hook.dll"
  local beat, beatAt, doneSeq = nil, 0, nil
  local sceneId, sc, tm, queue, seq = nil, nil, nil, {}, 0
  local state, flow, paused, slot, dirty, written, readAt = "idle", nil, false, 1, {}, nil, 0
  local resetLogged = false                                    -- the first reset of a session says the battle phase
  local UC = {}
  local function live(class)                                   -- the battle's own object, never the class default
    for _, o in pairs(FindAllOf(class) or {}) do
      if valid(o) and not (safe(function() return o:GetFullName() end) or "Default__"):find("Default__") then return o end
    end
  end

  local function dll(fn) local f = package.loadlib(DLL, fn); if f then f(); return true end return false end
  local function ui() return safe(function() return sc.RefPauseWindow end) end
  -- the game's pause menu: "menu" on screen, "list" one of its lists in front of it (or closed: the caller knows), nil none
  local function menuState()
    local w = ui(); if not valid(w) then return nil end
    local v, a = safe(function() return w:GetVisibility() end), safe(function() return w.ColorAndOpacity.A end)
    if v == 3 and (a or 0) > 0.95 then return "menu" end
    return v ~= 1 and "fading" or "list"
  end
  local function shift(o, y) if valid(o) then pcall(function() o:SetRenderTranslation({ X = 0.0, Y = y }) end) end end

  -- a training setting into the game's own store: the value object is made by the DLL (from Lua it crashed the game)
  local function setData(store, key, json)
    local lib = UC.lib
    if not valid(lib) then
      lib = StaticFindObject("/Script/UMGUtil.Default__UMGUtilUIDataObjectLibrary"); UC.lib = lib
      UC.int = StaticFindObject("/Script/UMGUtil.UMGUtilUIDataObjectLibrary:Conv_IntToUIDataObject")
      UC.bool = StaticFindObject("/Script/UMGUtil.UMGUtilUIDataObjectLibrary:Conv_BooleanToUIDataObject")
    end
    local f = StaticFindObject("/UMGUtil/GameData/GameDataProxy.GameDataProxy_C:SetData")
    if not (valid(lib) and valid(UC.int) and valid(UC.bool) and valid(f) and valid(store)) then return false end
    local o = {}
    f:ForEachProperty(function(p) o[p:GetFName():ToString()] = p:GetOffset_Internal() end)
    local isBool = json == "true" or json == "false"
    if not o.Key or not o.Value or not (isBool or json:match("^%-?%d+$")) then return false end
    local h = io.open(MOD_DIR .. "sc6hook_uicmd.txt", "w"); if not h then return false end
    h:write(string.format("lib %X\n%s %X 0 8\ntarget %X\nfunc %X %d %d -1 0\ncmd %s\njson %s\n", lib:GetAddress(), isBool and "bool" or "int",
      (isBool and UC.bool or UC.int):GetAddress(), store:GetAddress(), f:GetAddress(), o.Key, o.Value, key, json))
    h:close(); dll("sc6hook_uicmd")
    return true
  end

  local function setPause(on)
    paused = on
    local fl = StaticFindObject("/Script/LuxorGame.Default__LuxBattleFunctionLibrary")
    local ok, err = pcall(function() fl:SetBattlePause(sc, 0, on) end)
    if not ok then log("practice menu: pause failed: " .. tostring(err)) end
  end

  local function writeState()
    local c = valid(tm) and safe(function() return tm:GetDummyCustomizer() end)
    local m1, m2 = 0, 0
    if valid(c) then m1 = safe(function() return c:GetMoveType(slot - 1, 0) end) or 0; m2 = safe(function() return c:GetMoveType(slot - 1, 1) end) or 0 end
    local bm = live("LuxBattleManager")
    local rp = valid(bm) and safe(function() return bm:IsExistShortReplay() end) and 1 or 0
    local s = string.format("seq=%d state=%s m1=%s m2=%s replay=%d\n", doneSeq or 0, state, tostring(m1), tostring(m2), rp)
    if s == written then return end
    local f = io.open(SP .. ".tmp", "w"); if not f then return end
    f:write(s); f:close(); os.remove(SP)
    if os.rename(SP .. ".tmp", SP) then written = s end
  end

  -- the menu's rows, and the lit one: the only one whose last animation is focusIn (off screen they never end)
  local function menuRows()
    local r = {}
    for _, class in ipairs({ "LuxLabeledItem_C", "LuxLabeledSpinBox_C", "LuxLabeledTextContentItem_C" }) do
      for _, o in pairs(FindAllOf(class) or {}) do
        local full = safe(function() return o:GetFullName() end) or ""
        if full:find("LuxPaginatePauseMenuWindow_C", 1, true) and not full:find("Default__", 1, true) then
          r[#r + 1] = { o = o, name = safe(function() return o.UINodeName:ToString() end) or "" }
        end
      end
    end
    return r
  end
  local function litRow(rows)
    local lit, n = nil, 0
    for _, r in ipairs(rows) do
      local anim = valid(r.o) and safe(function()
        local a = r.o.ActiveSequencePlayers
        return #a > 0 and a[#a].Animation:GetFName():ToString() or nil
      end)
      if anim and anim:find("^focusIn") then lit, n = r.name, n + 1 end
    end
    if n == 1 then return lit end
  end

  local function finishFlow(why)
    SC6_LIST_UP = nil
    log("practice menu: game list " .. why)
    shift(safe(function() return sc.RefBattleMenu end), 9000.0)
    pcall(function() sc:ClosePauseMenu() end)
    flow = { step = "closed", at = os.clock(), run = flow.run, page = flow.page }
  end
  -- one step of opening / watching / closing one of the game's lists; nil when it is over
  local function stepFlow()
    local now, st = os.clock(), menuState()
    local bmenu = safe(function() return sc.RefBattleMenu end)
    if flow.step == "page" then
      setData(safe(function() return sc.TrainingSettingsData end), "TrainingPauseMenuPageNo", tostring(flow.page))
      flow.step, flow.at = "open", now
    elseif flow.step == "open" then
      shift(bmenu, 9000.0)
      local ok = pcall(function() sc:OpenPauseMenu(0) end)
      shift(ui(), 9000.0)
      flow.step, flow.at = ok and "wait" or "fail", now
    elseif flow.step == "wait" then
      shift(bmenu, 9000.0)
      shift(ui(), 9000.0)
      if st == "menu" then flow.readyAt = flow.readyAt or now else flow.readyAt = nil end
      if flow.readyAt and now - flow.readyAt > 0.35 then flow.step, flow.rows, flow.presses, flow.at = "down", menuRows(), 0, now
      elseif now - flow.at > 3 then flow.step = "fail" end
    elseif flow.step == "down" then
      shift(bmenu, 9000.0)
      if now - flow.at > 8 or flow.presses > 30 then flow.step = "fail"; return end
      if now - (flow.keyAt or 0) < 0.08 then return end
      local lit = litRow(flow.rows)
      if not lit then return end
      flow.keyAt = now
      if lit == flow.row then dll("sc6hook_key_enter"); flow.step, flow.at = "enter", now; SC6_LIST_UP = not flow.run or nil   -- the block at the end gives the list its lettering
      else flow.presses = flow.presses + 1; dll("sc6hook_key_down") end
    elseif flow.step == "enter" then
      if st == "list" then
        shift(bmenu, 0.0)
        if flow.run then flow = nil; log("practice menu: row started"); return end
        state = "list"; flow.step, flow.at = "list", now
      elseif now - flow.at > 1.5 then flow.step = "fail" end
    elseif flow.step == "list" then
      if st == "menu" or st == "fading" then state = "opening"; finishFlow("closed") end
    elseif flow.step == "fail" then finishFlow("did not open (page " .. flow.page .. ", row " .. flow.row .. ")")
    elseif flow.step == "closed" then
      if now - flow.at > 0.35 then
        shift(bmenu, 0.0)
        -- an action picked in the Dummy page's lists: the game applies it when its menu is left, so it is done here
        if flow.page == 1 then pcall(function() sc:ApplyDummySlotSetting() end) end
        flow = nil
        if paused then setPause(true) end
      end
    end
  end

  local function apply()
    for fn in pairs(dirty) do
      local ok, err = pcall(function() sc[fn](sc) end)
      if not ok then log("practice menu: " .. fn .. " failed: " .. tostring(err)) end
    end
    dirty = {}
  end
  local function recorder(fn, ifBusy)
    local k = safe(function() return tm:GetKeyRecorder() end)
    if not valid(k) or (ifBusy and not safe(function() return k:IsRecording() or k:IsPlayingback() end)) then return end
    local ok, err = pcall(function() k[fn](k) end)
    if not ok then log("practice menu: " .. fn .. " failed: " .. tostring(err)) end
  end
  local function run(line)
    local cmd, rest = line:match("^(%a+)%s*(.-)%s*$")
    if cmd == "pause" then
      if rest == "1" then recorder("StopRecordAndPlayback", true) end
      setPause(rest == "1")
    elseif cmd == "record" then recorder("ReadyToRecord")        -- its menu row did nothing from the hidden menu
    elseif cmd == "play" then recorder("ReadyToPlayback")
    elseif cmd == "reset" then
      local bm = live("LuxBattleManager")
      -- a reset during the round's end (the YOU WIN screen after a ring out) left both fighters without input until
      -- Practice was restarted (2026-12-20): ignore it while the battle is in its round-end phase (ELuxBattleMode
      -- GAMESET = 3 or WIN = 5, MODLOG.md). Not IsMatchDecided / Round.WinnerIndex: in Practice they stay set during
      -- normal play, so no reset worked at all (2026-12-21)
      local mode = tonumber(safe(function() return bm.BattleMode end))
      if mode == 3 or mode == 5 then
        log("practice menu: reset ignored at the round's end (mode=" .. tostring(mode) .. ")")
        return
      end
      -- the game's own LB + RB reset, pressed by the DLL: instant, with control at once (2026-12-21).
      -- TrainingModePositionReset left the fighters without control for a second or two; only a DLL without the press uses it
      local pressed = dll("sc6hook_pad_reset")
      if not resetLogged then resetLogged = true
        log("practice menu: reset (mode=" .. tostring(mode) .. (pressed and ", LB + RB" or ", TrainingModePositionReset") .. ")") end
      if not pressed then
        local ok, err = pcall(function() bm:TrainingModePositionReset() end)
        if not ok then log("practice menu: position reset failed: " .. tostring(err)) end
      end
    elseif cmd == "set" then
      local where, key, json = rest:match("^(%S+)%s+(%S+)%s+(%S+)$")
      local n = tonumber(where)
      local store = safe(function() if n then return sc.DummySlotData[n] end return sc.TrainingSettingsData end)
      if not (key and setData(store, key, json)) then log("practice menu: could not set " .. rest) end
      if n then dirty.ApplyDummySlotSetting = true
      elseif key == "dummy.slotNo" then slot = (tonumber(json) or 0) + 1; dirty.ApplyDummySlotSetting = true
      elseif key and key:find("^position%.") then dirty.ApplyPositionSetting = true
      elseif key and key:find("TrainingMode$") then dirty.ApplyDummyMode = true end
    elseif cmd == "apply" then apply()
    elseif cmd == "erase" then
      local k = safe(function() return tm:GetKeyRecorder() end)
      local ok, err = pcall(function() k:ResetSlotInfo(tonumber(rest) or 0) end)
      if not ok then log("practice menu: erase failed: " .. tostring(err)) end
    elseif cmd == "open" or cmd == "run" then
      local page, row = rest:match("^(%d+)%s+([%w_]+)$")
      if page and not (tonumber(page) == 2) then               -- page 2 is the game's ranked search: never
        flow = { step = "page", page = tonumber(page), row = row, run = cmd == "run", at = os.clock() }
        state = "opening"
      end
    elseif cmd then log("practice menu: unknown command " .. line) end
  end

  local fast = false
  local function tick()
    local scene = valid(flowLauncher) and safe(function() return flowLauncher:GetOuter().CurrentScene end) or nil
    local name = valid(scene) and safe(function() return scene:GetFName():ToString() end) or ""
    if not name:find("^TrainingBattleScene_C") then
      if sceneId then sceneId, sc, tm, queue, flow, state, paused, dirty, written = nil, nil, nil, {}, nil, "idle", false, {}, nil end
      return
    end
    local txt = readAll(FP)
    local b = txt and txt:match("beat=(%d+)")
    if b and b ~= beat then beat, beatAt = b, os.clock() end
    local on = b ~= nil and os.clock() - beatAt < 4
    if on and sceneId ~= name then
      sc, tm = scene, live("LuxBattleTrainingManager")
      if not valid(tm) then return end
      sceneId, written = name, nil
      log("practice menu: the launcher's menu is on - the game's pause menu is off (" .. name .. ")")
    elseif not on then
      if sceneId then
        pcall(function() scene.bAllowControllPauseMenu = true; scene.bEnableLongPressPause = true end)
        if flow then shift(safe(function() return scene.RefBattleMenu end), 0.0); shift(ui(), 0.0) end
        if paused then setPause(false) end
        sceneId, queue, flow, state = nil, {}, nil, "idle"
        log("practice menu: the launcher is gone - the game's pause menu is back on")
      end
      return
    end
    pcall(function() sc.bAllowControllPauseMenu = false; sc.bEnableLongPressPause = false end)
    if not flow and menuState() == "menu" then                 -- a controller was unplugged: the game opened its menu
      log("practice menu: the game's pause menu opened by itself - closed"); pcall(function() sc:ClosePauseMenu() end)
    end
    local s = tonumber(txt:match("seq=(%d+)") or "")
    if s and s ~= seq and #queue == 0 and not flow then
      seq = s
      for line in txt:gmatch("[^\r\n]+") do if not line:find("^%a+=") then queue[#queue + 1] = line end end
      queue[#queue + 1] = "done"
    end
    if flow then stepFlow()
    elseif #queue > 0 then
      local line = table.remove(queue, 1)
      if line == "done" then doneSeq = seq; state = "idle" else run(line) end
    end
    if os.clock() - readAt > 0.2 or flow then readAt = os.clock(); writeState() end
  end
  gameLoop(40, function() local ok, err = pcall(tick); if not ok then log("practice menu error: " .. tostring(err)) end end)
end

-- ---------- stage list for the launcher's overlay ----------
-- Once on the main menu: the game's regular stages (GetStageCodes) with their
-- display names, one "CODE<tab>Name" line each, to sc6probe_stages.txt. The bridge shows these in Stage Select and
-- keeps only the stages both PCs have. Only codes from the game's own list are passed back to it (an invalid stage
-- index crashed the game on 2026-11-25: GetStageCodeByStageIndex is never called).
local stagesWritten = false
local function strOf(v)
  if v == nil then return nil end
  local okG, inner = pcall(function() return v:get() end)      -- table elements come wrapped (RemoteUnrealParam)
  if okG and inner ~= nil then v = inner end
  local ok, s = pcall(function() return v:ToString() end)
  if ok and s then return s end
  return type(v) == "string" and v or tostring(v)
end
gameLoop(1000, function()
  if stagesWritten or not tostring(lastScene):find("^MainMenuScene") then return end
  stagesWritten = true
  local ok, err = pcall(function()
    local gc = FindFirstOf("LuxUIGameContent")
    if not valid(gc) then error("no LuxUIGameContent") end
    local list = gc:GetStageCodes()
    local codes = {}
    if type(list) == "table" then for _, c in ipairs(list) do codes[#codes + 1] = strOf(c) end
    else list:ForEach(function(_, c) codes[#codes + 1] = strOf(c:get()) end) end
    local lines = {}
    for _, code in ipairs(codes) do
      if code and code:find("^STG%d%d%d") then
        local okN, name = pcall(function() return strOf(gc:GetStageNameByStageCode(code)) end)
        -- the creator's test stage has no name in the game: ours (owner 2026-12-27)
        if code == "STG013" then okN, name = true, "Ruins of the Creators" end
        -- a name that is still a localisation id (*ID_...*) marks a stage the game does not offer: left out
        if okN and name and name ~= "" and not name:find("^%*") then lines[#lines + 1] = code .. "\t" .. name end
      end
    end
    local f = io.open(MOD_DIR .. "sc6probe_stages.tmp", "w")
    if not f then error("cannot write the stage list") end
    f:write(table.concat(lines, "\n"), "\n"); f:close()
    os.remove(MOD_DIR .. "sc6probe_stages.txt"); os.rename(MOD_DIR .. "sc6probe_stages.tmp", MOD_DIR .. "sc6probe_stages.txt")
    log("stages: " .. #lines .. " available stage(s) written for the launcher")
  end)
  if not ok then log("stages: list failed: " .. tostring(err)) end
end)

-- the fighting style -> CharaCode table (one "style<tab>CODE" line each) for the launcher's art cache: the game's art
-- files are named by CharaCode (UI_Chara_2D_012 = style 12). Retried every second on the main menu until the game's
-- content answers for most fighters (an empty or partial table is never written).
local codesWritten = false
gameLoop(1000, function()
  if codesWritten or not tostring(lastScene):find("^MainMenuScene") then return end
  local okC, errC = pcall(function()
    local lines = {}
    -- one object lookup per pass, not one per uncached style (81 FindFirstOf a second; object walks crashed UE4SS)
    local gc = gameContent()
    if not valid(gc) then return end
    for style = 0, 80 do
      local code = codeForStyle(style, gc)
      if code and code:match("^%x%x%x$") then lines[#lines + 1] = style .. "\t" .. code end
    end
    if #lines < 10 then return end
    local f = io.open(MOD_DIR .. "sc6probe_charcodes.tmp", "w")
    if not f then error("cannot write the fighter code table") end
    f:write(table.concat(lines, "\n"), "\n"); f:close()
    os.remove(MOD_DIR .. "sc6probe_charcodes.txt"); os.rename(MOD_DIR .. "sc6probe_charcodes.tmp", MOD_DIR .. "sc6probe_charcodes.txt")
    codesWritten = true
    log("charcodes: " .. #lines .. " fighter code(s) written for the launcher")
  end)
  if not okC then codesWritten = true; log("charcodes: failed: " .. tostring(errC)) end
end)

-- ---------- created fighters (Character Creation) for online matches ----------
-- Spec docs/design/specs/2026-12-09-created-characters-online-design.md. The list goes to sc6probe_creations.txt
-- ("index<TAB>style<TAB>name"); sc6hook.dll exports each one (creations\<i>.txt sync text, <i>.thumb picture) for the
-- launcher. For a match the bridge writes creation_left/right.txt and override.txt "cleft=1/cright=1, ctoken=<n>";
-- the DLL builds them with the game's profile factory and the override points that side at the built profile.
local function creationCallFile()
  local gc = gameContent()
  if not valid(gc) or gc:GetFName():ToString():find("^Default__") then return false end
  local fac = nil
  for _, f in ipairs(FindAllOf("LuxProfileFactory") or {}) do
    if valid(f) and not f:GetFName():ToString():find("^Default__") then fac = f; break end
  end
  if not fac then log("creation: no profile factory"); return false end
  local lines = { string.format("obj gc %X", gc:GetAddress()), string.format("obj factory %X", fac:GetAddress()) }
  local pd = nil
  for key, path in pairs({ getpd = "/Script/LuxorGame.LuxUIGameContent:GetProfileDataByCharaCode",
      kick = "/Script/LuxorGame.LuxProfileFactory:kickStartByProfileData", ship = "/Script/LuxorGame.LuxProfileFactory:shipOut" }) do
    local fobj = StaticFindObject(path)
    if not valid(fobj) then log("creation: no UFunction " .. path); return false end
    local props = {}
    fobj:ForEachProperty(function(p)
      local n = p:GetFName():ToString()
      props[#props + 1] = n .. "=" .. p:GetOffset_Internal() .. ":0"
      if key == "getpd" and n == "ProfileData" then pd = p end
    end)
    lines[#lines + 1] = string.format("fn %s %X %s", key, fobj:GetAddress(), table.concat(props, ","))
  end
  if not pd then log("creation: no ProfileData property"); return false end
  lines[#lines + 1] = string.format("prop pdprop %X", pd:GetAddress())
  local f = io.open(MOD_DIR .. "sc6hook_creation_call.txt", "w")
  if not f then return false end
  f:write(table.concat(lines, "\n") .. "\n"); f:close()
  return true
end

local function creationDll(export)
  local fn, err = package.loadlib(MOD_DIR .. "sc6hook.dll", export)
  if not fn then log("creation: " .. export .. " not found: " .. tostring(err)); return false end
  fn()
  return true
end

-- the list, at each return to the main menu (a creation made or deleted in Character Creation shows up next time)
local function listCreations()
  local gc = gameContent()
  if not valid(gc) or gc:GetFName():ToString():find("^Default__") then return end
  local lines = {}
  for i = 0, 63 do
    local prof = safe(function() return gc:GetCreationProfileByCharaCode("UNIQUE", i) end)
    if not valid(prof) then break end
    local style = safe(function() return prof.STYLE end)
    local name = tostring(safe(function() return gc:GetCharaNameByCharaCode("UNIQUE", i):ToString() end) or ""):gsub("[%c]", " ")
    if style then lines[#lines + 1] = i .. "\t" .. style .. "\t" .. name end
  end
  local text = table.concat(lines, "\n") .. "\n"
  local done = tonumber((readAll(MOD_DIR .. "creations/done.txt") or ""):match("%d+") or "")
  if readAll(MOD_DIR .. "sc6probe_creations.txt") == text and done == #lines then return end
  if #lines > 0 then
    if not creationCallFile() then return end
    local f = io.open(MOD_DIR .. "sc6hook_creation_req.txt", "w"); f:write("export " .. #lines .. "\n"); f:close()
    os.remove(MOD_DIR .. "creations/done.txt")
    creationDll("sc6hook_creation_export")
  end
  local f = io.open(MOD_DIR .. "sc6probe_creations.tmp", "w")
  if not f then return end
  f:write(text); f:close()
  os.remove(MOD_DIR .. "sc6probe_creations.txt"); os.rename(MOD_DIR .. "sc6probe_creations.tmp", MOD_DIR .. "sc6probe_creations.txt")
  log("creations: " .. #lines .. " created fighter(s) listed for the launcher")
end
local creationsListedAt = nil
gameLoop(1000, function()
  if not tostring(lastScene):find("^MainMenuScene") or creationsListedAt == sceneSince then return end
  creationsListedAt = sceneSince
  local ok, err = pcall(listCreations)
  if not ok then log("creations: list failed: " .. tostring(err)) end
end)

-- builds this match's created fighters once per ctoken (called from the override poll, on the game thread)
creation.sync = function(o)
  local tok = o.ctoken or 0
  if tok == creation.token then return end
  creation.token, creation.product, creation.name = tok, {}, {}
  if tok == 0 then return end
  local status = {}
  local ok, err = pcall(function()
    if not creationCallFile() then error("no call file") end
    os.remove(MOD_DIR .. "sc6hook_creation_built.txt")
    creationDll("sc6hook_creation_build")
    local built = readAll(MOD_DIR .. "sc6hook_creation_built.txt") or ""
    for side, addr, res in built:gmatch("(%a+) (%x+) (%a+)") do
      local s = side == "left" and "L" or "R"
      if res == "ok" then
        for _, p in ipairs(FindAllOf("LuxCreationProfile") or {}) do
          if valid(p) and string.format("%X", p:GetAddress()) == addr then creation.product[s] = p end
        end
        if creation.product[s] then
          creation.name[s] = safe(function() return creation.product[s].characterName:ToString() end)
        else res = "missing" end
      end
      if res ~= "none" then status[#status + 1] = s .. " " .. res end
      log(string.format("creation: %s side %s %s", side, res, tostring(creation.name[s])))
    end
  end)
  if not ok then log("creation: build failed: " .. tostring(err)) end
  -- the bridge reports a side that fell back to its base fighter
  local f = io.open(MOD_DIR .. "sc6probe_creation_status.txt", "w")
  if f then f:write("token " .. tok .. "\n" .. table.concat(status, "\n") .. "\n"); f:close() end
end

-- ---------- Frame interpolation (hook/interp.inc.c): the objects the DLL needs, once per battle ----------
-- Only while sc6hook_interp.txt asks for something: the engine, the camera, and every skinned component of the running
-- fight go to sc6probe_interp_map.txt; the file goes when the battle does. The one search per battle runs about a second
-- into the fight, when everything exists ("never search during a fight" is about repeated searches). Nothing is changed.
-- Offline and in Conventus matches (mode=ggpo), which are offline Versus fights to the game. Not for replays, watching or
-- the lockstep mode, only in a Versus or Training battle, and only with the game's offline input log class (its own online
-- modes use another one, MODLOG "Hook map from SDK dump").
-- "parts=1" in the file adds the fighters' own unskinned parts (weapons that are plain meshes).
do
  local FI, FM = MOD_DIR .. "sc6hook_interp.txt", MOD_DIR .. "sc6probe_interp_map.txt"
  local doneFor, since = nil, 0
  os.remove(FM)                                    -- a crash may have left one with dead addresses
  local function drop() if doneFor then os.remove(FM); doneFor = nil; log("interp: map removed") end since = 0 end
  local function word(s) return (tostring(s or "?"):gsub("%s", "_"):sub(1, 48)) end   -- 120 lines must fit the DLL's 16 KB (fi_file)
  local function cls(o) return word(safe(function() return o:GetClass():GetFName():ToString() end)) end
  local function owner(c) return safe(function() return c:GetOwner() end) end
  gameLoop(500, function()
    local ok, err = pcall(function()
      local want = readAll(FI)
      if not want or not want:find("mode=%a") or want:find("mode=off") then drop() return end
      local bm = battleManager()
      if not valid(bm) then drop() return end
      -- empty while a battle is taken down: such an object has address 0 (true in Lua), and asking it for its class crashes the game
      local ilog = safe(function() return bm.BattleFrameInputLog end)
      if not valid(ilog) then drop() return end
      local il = ilog:GetAddress()
      local class = safe(function() return ilog:GetClass():GetFName():ToString() end)
      local link = (readAll(MOD_DIR .. "sc6hook_ctl.txt") or ""):match("^%s*mode=(%a+)")
      local scene = tostring(lastScene)
      if class ~= "LuxBattleFrameInputLog" or link == "replay" or link == "netplay"
        or (lastScene and not scene:find("Versus") and not scene:find("Training")) then drop() return end
      local parts = want:find("parts=1") ~= nil
      local key = string.format("%X/%X/%s", bm:GetAddress(), il, tostring(parts))
      if doneFor == key then return end
      if doneFor then drop() end
      if bm.BattleMode ~= 2 then since = 0 return end   -- 2 = the fight runs (intro, KO and loading are others)
      since = since + 1
      if since < 2 then return end
      doneFor = key                                      -- one try per battle, also when it fails
      local engine, cam = FindFirstOf("GameEngine"), FindFirstOf("PlayerCameraManager")
      if not valid(engine) then error("no GameEngine") end
      local t = { string.format("engine %X %s", engine:GetAddress(), cls(engine)), string.format("manager %X", bm:GetAddress()), string.format("log %X", il) }
      local camOff = 0                                   -- where the engine's own description puts the camera cache
      safe(function() StaticFindObject("/Script/Engine.PlayerCameraManager"):ForEachProperty(function(p)
        if p:GetFName():ToString():find("^CameraCache") then camOff = p:GetOffset_Internal() end end) end)
      if valid(cam) then t[#t + 1] = string.format("cam %X %s %d", cam:GetAddress(), cls(cam), camOff) end
      for k, path in pairs({ camloc = "/Script/Engine.PlayerCameraManager:GetCameraLocation", camrot = "/Script/Engine.PlayerCameraManager:GetCameraRotation",
          c2w = "/Script/Engine.SceneComponent:K2_GetComponentToWorld" }) do
        local f = StaticFindObject(path)
        if valid(f) then t[#t + 1] = string.format("fn %s %X", k, f:GetAddress()) else log("interp: no " .. path) end
      end
      -- not the weapon trails (36 of them would push the second fighter off the list); 120: the DLL takes 128
      local owners, n, left = {}, 0, 0
      for _, c in ipairs(FindAllOf("SkinnedMeshComponent") or {}) do
        local name = valid(c) and safe(function() return c:GetFullName() end) or "Default__"
        if not name:find("Default__") then
          local o = owner(c)
          if valid(o) and cls(o):find("^LuxTraceMeshActor") then -- a trail
          elseif valid(o) and n >= 120 then left = left + 1
          elseif valid(o) then
            owners[o:GetAddress()] = true; n = n + 1
            t[#t + 1] = string.format("skin %X %s %s", c:GetAddress(), cls(c), word(safe(function() return o:GetFName():ToString() end)))
          end
        end
      end
      if parts then
        for _, c in ipairs(FindAllOf("StaticMeshComponent") or {}) do
          local o = n < 120 and valid(c) and owner(c)
          if o and valid(o) and owners[o:GetAddress()] then
            n = n + 1; t[#t + 1] = string.format("part %X %s %s", c:GetAddress(), cls(c), word(safe(function() return o:GetFName():ToString() end)))
          end
        end
      end
      -- what the engine is set to: read only, for the probe's reader
      for _, k in ipairs({ "bUseFixedFrameRate", "FixedFrameRate", "bSmoothFrameRate", "MinDesiredFrameRate" }) do
        log("interp: GameEngine." .. k .. " = " .. tostring(safe(function() return engine[k] end)))
      end
      log("interp: InputDelay = " .. tostring(safe(function() return bm.BattleFrameInputLog.InputDelay end)) .. ", frame limit = "
        .. tostring(safe(function() return FindFirstOf("GameUserSettings").FrameRateLimit end)))
      t[#t + 1] = "end"
      local f = io.open(FM, "w")
      if f then f:write(table.concat(t, "\n") .. "\n"); f:close(); log("interp: map written, " .. n .. " components, " .. left .. " left out") end
    end)
    if not ok then log("interp: error " .. tostring(err)) end
  end)
end

-- an object the mod loaded itself stays loaded until the game closes (the DLL marks it); no object: can that be done?
local function keepLoaded(o)
  local keep = package.loadlib(MOD_DIR .. "sc6hook.dll", "sc6hook_keep")
  if not keep or not o then return keep ~= nil end
  local f = io.open(MOD_DIR .. "sc6hook_keep.txt", "w"); f:write(string.format("%x", o:GetAddress())); f:close(); keep()
  return true
end

-- Ruins of the Creators (STG013, Character Creation's test stage): day, evening and night, one round each, then day again. The game's
-- other changing stages do this in their level blueprint; this one lists its evening and night levels but never loads them. They are
-- loaded hidden during the intro, so a round only shows one set and hides the other. By round number: the same on both PCs. Looks
-- only: the fight reads none of it. Practice stays on day.
do
  local TIMES, PARTS = { "Day", "Eve", "Ngt" }, { "BGBase", "BGVFX", "Lighting" }
  local battle, sets, shown, pending, tries, wait, lastError = nil, nil, 1, nil, 0, 0, nil
  local function find()
    local all, n = {}, 0
    for _, cls in ipairs({ "LevelStreamingAlwaysLoaded", "LevelStreamingKismet" }) do
      for _, o in ipairs(FindAllOf(cls) or {}) do
        local name = valid(o) and safe(function() return o:GetWorldAssetPackageFName():ToString() end) or ""
        local part, time = name:match("/STG013_(%a+)_(%a+)$")
        if part then all[time] = all[time] or {}; if not all[time][part] then n = n + 1 end; all[time][part] = o end
      end
    end
    return n == #TIMES * #PARTS and all or nil
  end
  local function each(i, fn) for _, p in ipairs(PARTS) do local o = sets[TIMES[i]][p]; if not valid(o) or fn(o) == false then return false end end; return true end
  gameLoop(50, function()
    local bm = battleManager()
    if not bm then battle, sets, pending = nil, nil, nil; return end
    local ok, err = pcall(function()
      if battle ~= bm:GetAddress() then battle, sets, shown, pending, tries, wait = bm:GetAddress(), nil, 1, nil, 0, 0 end
      if not sets then
        if tries >= 10 then return end                                   -- another stage, or its levels are not there
        wait = wait - 1; if wait > 0 then return end
        wait = 10; tries = tries + 1
        if not valid(flowLauncher) or tostring(lastScene):find("^Training") or tostring(lastScene):find("^Creation") then return end
        local s = flowLauncher:GetBattleStageCode()
        if (type(s) == "string" and s or safe(function() return s:ToString() end)) ~= "STG013" then tries = 10; return end
        sets = find(); if not sets then return end
        for i = 2, #TIMES do each(i, function(o) o.bShouldBeVisible = false; o.bShouldBeLoaded = true end) end
        log("ruins: evening and night levels loading")
      end
      local mode, round = tonumber(bm.BattleMode), tonumber(bm.BattleTickInfo and bm.BattleTickInfo.InputRound)
      if pending then                                                    -- the new set is there: now the old one goes
        if each(shown, function(o) return o:IsLevelVisible() == true end) then each(pending, function(o) o.bShouldBeVisible = false end); pending = nil end
        return
      end
      if not mode or not round or mode == 6 or mode == 7 then return end   -- intros: the round number is not set yet
      local want = round % #TIMES + 1
      if want == shown or not each(want, function(o) return o:IsLevelLoaded() == true end) then return end
      each(want, function(o) o.bShouldBeVisible = true end)
      pending, shown = shown, want
      log(string.format("ruins: round %d, %s (mode %d)", round + 1, TIMES[want], mode))
    end)
    if not ok then tries = 10; sets = nil; if tostring(err) ~= lastError then lastError = tostring(err); log("ruins: error " .. lastError) end end
  end)

  -- Character Creation stands in the same ruins by bright day. Its night is loaded beside it and only hidden: that one is shown
  -- instead, dark like the launcher. The fighter keeps the day's own lights, so the colours picked look as they will in a fight. The
  -- game's other backdrops (evening, the plain one for pictures) are left to it: while it shows one, the night steps aside.
  local last, lastErr2
  local function names()
    local t = {}
    for _, o in ipairs(FindAllOf("LevelStreamingAlwaysLoaded") or {}) do
      if valid(o) and o:GetFullName():find("/Creation.Creation:", 1, true) then
        local n = safe(function() return o:GetWorldAssetPackageFName():ToString() end) or ""; t[n:match("([^/]+)$") or "?"] = o
      end
    end
    return t
  end
  gameLoop(300, function()
    if not inCreator then last = nil; return end
    local ok, err = pcall(function()
      local t = names()
      local function all(time, fn) for _, p in ipairs(PARTS) do local o = t["STG013_" .. p .. "_" .. time]; if o and fn(o) == false then return false end end; return true end
      local day, ngt = t.STG013_Lighting_Day, t.STG013_Lighting_Ngt
      if not (day and ngt) then return end
      local line = {}; for n, o in pairs(t) do line[#line + 1] = n .. "=" .. (o.bShouldBeVisible and "1" or "0") end; table.sort(line); line = table.concat(line, " ")
      if line ~= last then last = line; log("creator backdrop: " .. line) end
      local other = (t.STG013_Lighting_Eve and t.STG013_Lighting_Eve.bShouldBeVisible) or (t.ChromaKey and t.ChromaKey.bShouldBeVisible)
      if other then all("Ngt", function(o) o.bShouldBeVisible = false end)
      elseif day.bShouldBeVisible then
        if not ngt.bShouldBeVisible then all("Ngt", function(o) o.bShouldBeLoaded = true; o.bShouldBeVisible = true end)
        elseif all("Ngt", function(o) return o:IsLevelVisible() == true end) then
          local from, to = {}, {}
          for _, o in ipairs(FindAllOf("DirectionalLightComponent") or {}) do
            local time, l = (valid(o) and o:GetFullName() or ""):match("STG013_Lighting_(%a+):PersistentLevel%.(CharaLight%d)")
            if time == "Day" then from[l] = o elseif time == "Ngt" then to[l] = o end
          end
          for l, o in pairs(to) do local d = from[l]; if d then
            o.Intensity = d.Intensity; o.LightColor.R = d.LightColor.R; o.LightColor.G = d.LightColor.G; o.LightColor.B = d.LightColor.B
            o:SetVisibility(false, false); o:SetVisibility(true, false)
          end end
          all("Day", function(o) o.bShouldBeVisible = false end)
        end
      end
    end)
    if not ok and tostring(err) ~= lastErr2 then lastErr2 = tostring(err); log("creator backdrop: error " .. lastErr2) end
  end)

  -- Gairyu Isle's seagulls, the game's own: three stand at the arena's front edge and fly to the columns in the sea when a fighter
  -- comes close, a flock circles far out. As on Gairyu Isle by day and in the evening, not at night. Also in Practice.
  local GULLS = "/Game/DLC/09/Stage/STG016/Meshes/animal/Seagull/"
  local FLOCK = "/Game/DLC/09/Stage/STG016/VFX/ParticleSystems/STG016_Seagull_01.STG016_Seagull_01"
  local STAND = { { -70, -905, 0, 20 }, { 45, -930, 0, 160 }, { 150, -890, 0, 80 } }
  local PERCH = { { -690, -2985, 632 }, { 750, -3000, 1046 }, { -1592, -2776, 152 } }
  local here, birds, night, lastRound, count = nil, nil, nil, nil, 0
  local function spawn(ctx, cls, at)
    local gs = StaticFindObject("/Script/Engine.Default__GameplayStatics")
    local xf = { Rotation = { X = 0, Y = 0, Z = math.sin(math.rad(at[4] or 0) / 2), W = math.cos(math.rad(at[4] or 0) / 2) }, Translation = { X = at[1], Y = at[2], Z = at[3] }, Scale3D = { X = 1, Y = 1, Z = 1 } }
    local a = gs:BeginDeferredActorSpawnFromClass(ctx, cls, xf, 1, nil)
    gs:FinishSpawningActor(a, xf)
    return a
  end
  local function living(cls) local t = {}; for _, o in ipairs(FindAllOf(cls or "BP_Seagull_C") or {}) do if valid(o) and not o:GetFullName():find("Default__", 1, true) and not o:IsActorBeingDestroyed() then t[#t + 1] = o end end; return t end
  local function putOut(bm)                                                -- fresh ones each round: those that flew off stay on the columns
    local gull, perch = StaticFindObject(GULLS .. "BP_Seagull.BP_Seagull_C"), StaticFindObject(GULLS .. "BP_ReservableTargetPoint.BP_ReservableTargetPoint_C")
    if not (valid(gull) and valid(perch)) then return false end
    for _, o in ipairs(living("BP_ReservableTargetPoint_C")) do o:K2_DestroyActor() end
    local old, new = living(), {}
    for _, at in ipairs(PERCH) do spawn(bm, perch, at) end
    for i, at in ipairs(STAND) do new[i] = spawn(bm, gull, at) end
    -- The game lists its stage actors at every round start, gulls included, and reads each one when a fighter hits a wall. A
    -- destroyed one leaves an empty place there, which stops the game: the new gull takes the place first. One that cannot be
    -- replaced is only hidden.
    local list = FindFirstOf("LuxBattleStageActorManager"); list = valid(list) and list.StageActorList
    for i, o in ipairs(old) do
      local at, clear = o:GetAddress(), true
      for k = 1, list and #list or 0 do
        if valid(list[k]) and list[k]:GetAddress() == at then
          if new[i] then list[k] = new[i] end
          if list[k]:GetAddress() == at then clear = false end
        end
      end
      if clear then o:K2_DestroyActor() else o:SetActorHiddenInGame(true); log("ruins: a seagull stays, hidden") end
    end
    return true
  end
  gameLoop(500, function()
    local bm = battleManager()
    if not bm then here, birds = nil, nil; return end
    local ok, err = pcall(function()
      if here ~= bm:GetAddress() then here, birds, night, lastRound, count = bm:GetAddress(), nil, false, nil, 0 end
      if birds == false then return end
      if not birds then
        count = count + 1; if count > 20 then birds = false; return end
        if not valid(flowLauncher) then return end
        if tostring(lastScene):find("^Creation") then birds = false; return end
        local s = flowLauncher:GetBattleStageCode()
        if (type(s) == "string" and s or safe(function() return s:ToString() end)) ~= "STG013" then birds = false; return end
        if #living() == 0 then                                             -- a rematch on the loaded stage still has them
          if not keepLoaded() then error("cannot be kept") end
          for _, p in ipairs({ GULLS .. "BP_Seagull.BP_Seagull", GULLS .. "BP_ReservableTargetPoint.BP_ReservableTargetPoint", FLOCK }) do LoadAsset(p) end   -- without _C: that name only exists once it is loaded
          local ps = StaticFindObject(FLOCK)
          -- kept for the whole session: after this stage the game would drop them but not their packages, and then Gairyu Isle,
          -- which has them too, stops the game ("Missing Dependency, request for BP_ReservableTargetPoint_C")
          for _, p in ipairs({ GULLS .. "BP_Seagull.BP_Seagull_C", GULLS .. "BP_ReservableTargetPoint.BP_ReservableTargetPoint_C", FLOCK }) do local o = StaticFindObject(p); if valid(o) then keepLoaded(o) end end
          if not valid(ps) or not putOut(bm) then log("ruins: no seagulls in this game"); birds = false; return end
          StaticFindObject("/Script/Engine.Default__GameplayStatics"):SpawnEmitterAtLocation(bm, ps, { X = -2293, Y = -8423, Z = 1825 }, { Pitch = 0, Yaw = 165, Roll = 0 }, false)
        end
        birds = true; log("ruins: seagulls: " .. #living())
      end
      local mode, round = tonumber(bm.BattleMode), tonumber(bm.BattleTickInfo and bm.BattleTickInfo.InputRound)
      local dark, fresh = TIMES[shown] == "Ngt", mode and round and mode ~= 6 and mode ~= 7 and round ~= lastRound
      if fresh then
        if lastRound and not dark then putOut(bm) end
        lastRound = round
      end
      if dark ~= night then
        night = dark
        for _, o in ipairs(living()) do o:SetActorHiddenInGame(dark) end
        for _, o in ipairs(FindAllOf("ParticleSystemComponent") or {}) do if valid(o) and valid(o.Template) and o.Template:GetFullName():find("STG016_Seagull_01", 1, true) then o:SetHiddenInGame(dark, false) end end
      end
    end)
    if not ok then birds = false; log("ruins: seagulls: error " .. tostring(err)) end
  end)
end

-- The fight timer bigger, for a health bar pack that asks for it (bars.json timerScale; the launcher writes sc6probe_timer.txt). The two
-- digits are pictures of 32 x 42 whose places overlap a little; each is enlarged and moved so that both sit side by side round the
-- middle of the plate. A last single digit stands in the middle.
do
  local TENS, ONES, HALF = -13, 12, 15.3                                   -- the middles of the two places, and half a digit's step, at size 1
  local battle, huds, tries = nil, nil, 0
  gameLoop(250, function()
    local bm = battleManager()
    if not bm then battle, huds = nil, nil; return end
    local ok, err = pcall(function()
      if battle ~= bm:GetAddress() then battle, huds, tries = bm:GetAddress(), nil, 0 end
      if not huds then
        tries = tries + 1; if tries > 60 or tries % 4 ~= 1 then return end
        local k = tonumber(readAll(MOD_DIR .. "sc6probe_timer.txt") or "")
        if not k or k <= 1 or k > 2 then tries = 99; return end
        local found = {}
        for _, h in ipairs(FindAllOf("CockpitBase_C") or {}) do
          if valid(h) and h:GetFullName():find("CockpitBase_C_%d") and valid(h.timer_one_digit) and valid(h.timer_two_digits) then
            for _, w in ipairs({ h.timer_one_digit, h.timer_two_digits, h.timer_infinity }) do w:SetRenderScale({ X = k, Y = k }) end
            h.timer_two_digits:SetRenderTranslation({ X = -HALF * k - TENS, Y = 0 })
            found[#found + 1] = { ones = h.timer_one_digit, tens = h.timer_two_digits, k = k }
          end
        end
        if #found == 0 then return end
        huds = found; log(string.format("timer: %.2f times the size (%d)", k, #found))
      end
      for _, h in ipairs(huds) do
        if valid(h.ones) and valid(h.tens) then
          local v = h.tens:GetVisibility(); local alone = v == 1 or v == 2
          if alone ~= h.alone then h.alone = alone; h.ones:SetRenderTranslation({ X = (alone and 0 or HALF * h.k) - ONES, Y = 0 }) end
        end
      end
    end)
    if not ok then huds, tries = nil, 99; log("timer: error " .. tostring(err)) end
  end)
end

-- Ruins of the Creators' ring-out sides (bridge/src/ringedge.js). The launcher puts a second edge file beside the game's
-- own, under another name; the stage's path list decides which one a fight loads. Character Creation keeps the game's own
-- (its test fight has no ring outs), every other scene gets the open sides. The list is loaded once and kept, so a stage
-- load finds this one. sc6probe_edge.txt tells the launcher that it worked.
do
  local LIST, OWN, OPEN = "/Game/Battle/AssetPaths/Stage/SP_013.SP_013", "Battle/stage/STG013_Hit.hit", "Battle/stage/STG013_Open.hit"
  local state, kept = MOD_DIR .. "sc6probe_edge.txt", nil
  os.remove(state)
  local text = function(v) return type(v) == "string" and v or v:ToString() end
  gameLoop(200, function()
    local scene = tostring(lastScene)
    if kept == false or not (kept or scene:find("^MainMenuScene")) then return end
    local ok, err = pcall(function()
      if not kept then
        kept = false                                                       -- one try: a fault here must not repeat
        if not readAll(MOD_DIR .. "sc6probe_edge_on.txt") then return end   -- the launcher has not made the file
        LoadAsset(LIST)
        local list = StaticFindObject(LIST)
        if not valid(list) or text(list.RawAssets[1].Path) ~= OWN then error("the stage's path list is not as expected") end
        if not keepLoaded(list) then error("it cannot be kept") end
        kept = list
      end
      local want = scene:find("^Creation") and OWN or OPEN
      if text(kept.RawAssets[1].Path) ~= want then
        kept.RawAssets[1].Path = want
        local now = text(kept.RawAssets[1].Path)
        if now ~= want then error("the path did not change: " .. now) end
        log("ruins: edge file " .. now .. " (" .. scene .. ")")
      end
      if want == OPEN and not readAll(state) then local f = io.open(state, "w"); f:write("open"); f:close() end
    end)
    if not ok then kept = false; os.remove(state); log("ruins: edges stay as the game has them: " .. tostring(err)) end
  end)
end

-- ---------- test bots: sc6probe_cpu.txt from the launcher (bridge/src/cpubot.js); nothing happens without that file ----------
-- The game's CPU plays one side of the match (the DLL starts it as PvC / CvP). Its level and style are set here once the
-- battle exists, and again for every round.
do
  local last = nil
  gameLoop(500, function()
    local txt = readAll(MOD_DIR .. "sc6probe_cpu.txt")
    if not txt then last = nil return end
    local ok, err = pcall(function()
      local side, level, tendency = txt:match("^side=([12]) level=([1-5]) tendency=([0-4])%s*$")
      local bm = side and battleManager()
      if not bm or tonumber(bm.BattleMode) ~= 2 then last = nil return end   -- between rounds: set it again (a new battle can sit at the old one's address)
      local c = bm.BattleAICustomizer
      local key = string.format("%X %s", bm:GetAddress(), txt)
      if key == last then return end
      last = key
      if not valid(c) then log("cpu: the battle has no CPU settings object") return end
      c:SetAIPlayerIndex(tonumber(side) - 1)
      c:SetDifficulty(tonumber(level))
      c:SetTendency(tonumber(tendency))
      c:ApplySetting()
      log(string.format("cpu: side %s plays at level %s, style %s", side, level, tendency))
    end)
    if not ok then last = txt log("cpu: error " .. tostring(err)) end
  end)
end

-- Character Creation in the launcher's look. The game keeps running its menus; their pictures come from the launcher's pak
-- (bridge/src/creatorui.js), this gives them the launcher's lettering, colours and places, and takes out what Conventus does not
-- offer: stickers, battle comments, sharing over the network, player licenses.
do
  local DLL = MOD_DIR .. "sc6hook.dll"
  local function dll(fn) local f = package.loadlib(DLL, fn); if f then f(); return true end return false end
  local HEAD, BODY = "RobotoTiny", "Font_00"                       -- Cinzel Decorative (from the pak); the game's serif
  local GOLD, WHITE, SOFT = { R = 0.76, G = 0.515, B = 0.162, A = 1 }, { R = 0.92, G = 0.895, B = 0.84, A = 1 }, { R = 0.644, G = 0.701, B = 0.855, A = 1 }
  local fonts = {}
  local seen, lastErr, lastHome, lastTab, pressAt, was = {}, nil, nil, nil, 0, false
  local hidden, panels, listed = {}, {}, false
  local function inst(class)
    local r = {}
    for _, o in ipairs(FindAllOf(class) or {}) do if valid(o) and not o:GetFullName():find("Default__", 1, true) then r[#r + 1] = o end end
    return r
  end
  local function node(o) return safe(function() return o.UINodeName:ToString() end) or "" end
  local function text(o) return safe(function() return o.DisplayText:ToString() end) or "" end
  local function shown(w) local v = safe(function() return w:GetVisibility() end); return v ~= nil and v ~= 1 and v ~= 2 and (safe(function() return w.ColorAndOpacity.A end) or 0) > 0.02 end
  -- the animation a menu entry ended on: focusIn = lit
  local function lit(o)
    local a = safe(function() local s = o.ActiveSequencePlayers; return #s > 0 and s[#s].Animation:GetFName():ToString() or nil end)
    return a ~= nil and a:find("^focusIn") ~= nil
  end
  local function entryOf(o)                                          -- the menu entry a text stands in
    local w = safe(function() return o:GetOuter():GetOuter() end)     -- its widget tree's owner
    local c = valid(w) and safe(function() return w:GetClass():GetFName():ToString() end) or ""
    return w, c
  end
  local function color(t, c) t:SetColorAndOpacity({ SpecifiedColor = c, ColorUseRule = 0 }) end
  local function face(t, path, size)
    local f = fonts[path]
    if not valid(f) then
      f = nil
      for _, o in ipairs(inst("Font")) do                            -- the game keeps one per language: that one first
        if safe(function() return o:GetFName():ToString() end) == path and (not f or o:GetFullName():find("/L10N/", 1, true)) then f = o end
      end
      if not f then return end
      fonts[path] = f
    end
    t.Font.FontObject = f; if size then t.Font.Size = size; t.FontSize = size end
    t:SetFont(t.Font); if size then t:SetFontSize(size) end
  end
  local function dress(t)
    local id = t:GetAddress(); local s, k = seen[id], text(t)
    if not s or not s.o:IsValid() or s.name ~= t:GetFullName() then
      local w, c = entryOf(t); s = { o = t, name = t:GetFullName(), w = w, c = c, n = node(t), loc = safe(function() return t.LocTextId:ToString() end) or "" }
      seen[id] = s
    end
    if s.k ~= k then
      local cut = k:gsub("Colors/Patterns/Stickers", "Colors/Patterns"):gsub("colors, patterns, and stickers", "colors and patterns")
      if cut ~= k then pcall(function() t:SetDisplayText(FText(cut)) end); k = text(t) end
      s.k = k
      if k:find("<img", 1, true) then if k:gsub("<.->", ""):find("%a%a") then face(t, BODY) end      -- words between button pictures
      elseif k ~= "" then
        local title = s.c:find("^LuxBannerTopTitle") ~= nil or (s.c == "LuxSpinBoxItemText_C" and node(s.w):find("Menu$") ~= nil)   -- a page of the pause menu
        local head = title or s.n == "rightText" or s.n == "text" or s.n == "label" or s.n == "name" or s.n == "characterName" or s.loc ~= ""
        local latin = not k:find("[\196-\244]")                       -- Cinzel has the western letters only
        face(t, head and latin and HEAD or BODY, title and 24 or nil)
        s.base = title and GOLD or (s.loc ~= "" and s.n == "") and SOFT or WHITE      -- names of the values: pale blue, gold is the highlighted item's
        s.now = nil
        if title then t:SetShadowOffset({ X = 2, Y = 3 }); t:SetShadowColorAndOpacity({ R = 0.003, G = 0.005, B = 0.02, A = 0.95 }) end
      end
    end
    if s.c == "LuxCreationTabButton_C" and s.base then               -- the open tab: its frame shows
      local want = (safe(function() return s.w.Image_38.ColorAndOpacity.A end) or 0) > 0.15 and WHITE or SOFT
      if s.now ~= want then color(t, want); s.now = want end
    elseif s.base and s.base ~= GOLD and (s.c:find("Item") or s.c:find("SpinBox")) and not s.c:find("^LuxDouble") then
      local want = lit(s.w) and GOLD or s.base
      if s.now ~= want then color(t, want); s.now = want end
    elseif s.base and s.now ~= s.base then color(t, s.base); s.now = s.base end
  end
  -- the list of created characters as two cards of the main menu: on the right one the fighter's name large, as a player's on their
  -- profile card, and each line's label and value side by side (where they fit: other languages have longer ones)
  local ROWS = { { 2, 3 }, { 10, 11 }, { 14, 15 }, { 4, 5 }, { 6, 7 }, { 8, 9 }, { 12, 13 } }
  local moved = {}
  local function shift(o, x, y)
    local k = o:GetFullName(); local v = x .. "," .. y
    if moved[k] ~= v then moved[k] = v; o:SetRenderTranslation({ X = x, Y = y }) end
  end
  local function once(o, tag, fn) local k = o:GetFullName() .. tag; if not moved[k] then moved[k] = true; safe(fn) end end
  local function width(t) return safe(function() return t:GetDesiredSize().X end) or 0 end
  local function selectCards(win, texts)
    local T = {}
    for _, t in ipairs(texts) do
      local s = seen[t:GetAddress()]
      if s and s.c == "LuxCreationDataSelectWindow_C" and s.w:GetAddress() == win:GetAddress() then T[tonumber(t:GetFName():ToString():match("_(%d+)$")) or -1] = t end
    end
    local head, name = T[0], T[1]; if not (head and name) then return end
    local card = head:GetParent():GetParent():GetParent()
    shift(card, 8, 0)
    local parts = inst("LuxCreationDataSelectPanel_C")
    for _, p in ipairs(parts) do shift(p, -8, 0) end
    parts[#parts + 1] = win
    for _, o in ipairs(parts) do
      for _, n in ipairs({ "Window_Black", "Window_BG", "window_pattern", "Tab_line_01", "Tab_line_02" }) do once(o, n, function() o[n]:SetVisibility(1) end) end
    end
    once(head, "off", function() head:SetVisibility(2) end)
    once(name, "left", function() name.Slot:SetHorizontalAlignment(1); name:SetRenderTransformPivot({ X = 0, Y = 0.5 }) end)
    local w = width(name)
    if w > 0 then
      local k = math.floor(math.min(1.9, 410 / w) * 100) / 100
      if moved.scale ~= k then moved.scale = k; name:SetRenderScale({ X = k, Y = k }) end
    end
    shift(name, 0, -24)
    for _, r in ipairs(ROWS) do
      local a, b = T[r[1]], T[r[2]]
      if a and b then
        local wide = width(a) + width(b)
        local k = wide > 0 and math.floor(math.min(1, 398 / wide) * 100) / 100 or 1
        local fits = k >= 0.75; if not fits then k = 1 end
        shift(a, 0, fits and 27 or 0); shift(b, 0, fits and -17 or 0)
        for x, t in pairs({ [0] = a, [1] = b }) do
          local id = t:GetFullName() .. "k"
          if moved[id] ~= k then moved[id] = k; t:SetRenderTransformPivot({ X = x, Y = 0.5 }); t:SetRenderScale({ X = k, Y = k }) end
        end
      end
    end
    for _, b in ipairs(inst("LuxCreationTabButton_C")) do once(b, "tab", function() b.Image_38:SetVisibility(2) end) end
    for _, t in ipairs(inst("LuxCreationTabs_C")) do once(t, "fit", function() t:SetRenderTransformPivot({ X = 0, Y = 0.5 }); t:SetRenderScale({ X = 0.984, Y = 1 }) end) end   -- inside the card's trim
  end
  local function step()
    if not inst("LuxCreationMenu_C")[1] then                         -- the Mock Battle: only its pause menu is dressed
      local open = false
      for _, w in ipairs(inst("LuxPaginatePauseMenuWindow_C")) do if shown(w) then open = true end end
      if not open then return end
      for _, p in ipairs(inst("LuxBannerTitlePagingPanel_C")) do
        local id = p:GetFullName()
        if panels[id] ~= p:GetAddress() then
          panels[id] = p:GetAddress()
          for _, n in ipairs({ "Window_BG", "window_pattern" }) do safe(function() p[n]:SetVisibility(1) end) end
          safe(function() p.Border_0:SetBrushColor({ R = 1, G = 1, B = 1, A = 1 }) end)
        end
      end
      for _, t in ipairs(inst("UITextElement")) do dress(t) end
      return
    end
    local select = nil
    for _, w in ipairs(inst("LuxCreationDataSelectWindow_C")) do if shown(w) then select = w end end
    if select then dll("sc6hook_creator_lock") end
    for _, p in ipairs(inst("LuxCreationColorPaletteTextureWindow_C")) do   -- the colour picker's two lines
      local id = p:GetFullName()
      if panels[id] ~= p:GetAddress() then
        panels[id] = p:GetAddress()
        for _, n in ipairs({ "saturation", "Position" }) do safe(function() if valid(p[n]) then face(p[n], BODY); color(p[n], WHITE) end end) end
      end
    end
    for _, p in ipairs(inst("LuxCreationHomePanel_C")) do            -- the main menu's rows stand free: no box behind them
      if valid(p.Window_Black) and p.Window_Black:GetVisibility() ~= 1 then p.Window_Black:SetVisibility(1) end
    end
    local texts = inst("UITextElement")
    for _, t in ipairs(texts) do
      dress(t)
      if select then                                                 -- the prompts of what is taken out
        local k = text(t)
        if k == '<img id="button_Y">' or k == '<img id="button_START">' then
          local w, c = entryOf(t); if c == "LuxDoubleTextListItem_C" and w:GetVisibility() ~= 1 then w:SetVisibility(1); hidden[#hidden + 1] = w end
        end
      end
    end
    if select then selectCards(select, texts) else moved = {} end      -- opened again it is a new window
    if not select and #hidden > 0 then                               -- the next page uses the same entries for its own prompts
      for _, w in ipairs(hidden) do if valid(w) then w:SetVisibility(4) end end
      hidden = {}
    end
    -- battle comments: gone from the list, and the light steps over its place
    local now = os.clock()
    for _, i in ipairs(inst("LuxCreationHomeIconTextItem_C")) do
      local n = node(i)
      if n == "4" then if safe(function() return i:GetVisibility() end) ~= 1 then i:SetVisibility(1) end end
      if lit(i) then
        if n ~= "4" then lastHome = tonumber(n) or lastHome
        elseif now - pressAt > 0.2 then pressAt = now; dll((lastHome or 3) > 4 and "sc6hook_key_up" or "sc6hook_key_down") end
      end
    end
    for _, i in ipairs(inst("LuxCreationTabIcon_C")) do              -- the stickers page
      local n = node(i):match("^DecorMenuTab_(%d)")
      if n == "2" then
        if safe(function() return i:GetVisibility() end) ~= 1 then i:SetVisibility(1) end
        if lit(i) and now - pressAt > 0.4 then pressAt = now; dll(lastTab == "3" and "sc6hook_pad_lb" or "sc6hook_pad_rb") end
      elseif n and lit(i) then lastTab = n end
    end
  end
  gameLoop(80, function()
    if not inCreator then
      if was then was, seen, moved, lastHome, lastTab = false, {}, {}, nil, nil end
      if SC6_LIST_UP then                                            -- Practice's move list, lessons and controls: the same lettering
        listed = true; local rows = {}
        for _, t in ipairs(inst("UITextElement")) do safe(function() local _, c = entryOf(t); if not c:find("^Lux") then return end
          dress(t)
          local s = c == "LuxLabeledItem_C" and seen[t:GetAddress()]
          if s then                                                  -- lesson names: the whole list as small as its longest name needs
            local list = safe(function() return s.w:GetParent():GetAddress() end) or 0
            local z = tonumber(t.Font.Size) or 0; s.size = s.size or z
            local w = (safe(function() return t:GetDesiredSize().X end) or 0) * s.size / math.max(z, 1)
            local r = rows[list] or { w = 0 }; rows[list] = r; r[#r + 1] = { t, s, z }; if w > r.w then r.w = w end
          end
        end) end
        for _, r in pairs(rows) do
          for _, x in ipairs(r) do safe(function()
            local z = math.floor(x[2].size * math.max(0.6, math.min(1, 375 / math.max(r.w, 1))))
            if z ~= x[3] then x[1].Font.Size = z; x[1].FontSize = z; x[1]:SetFont(x[1].Font); x[1]:SetFontSize(z) end
          end) end
        end
      elseif listed then listed, seen = false, {} end
      return
    end
    was = true
    dll("sc6hook_net_off")                                         -- the creator never reaches the game maker's servers
    local ok, e = pcall(step)
    if not ok and tostring(e) ~= lastErr then lastErr = tostring(e); log("creator look: " .. lastErr) end
  end)
end
