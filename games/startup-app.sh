#!/bin/bash
set -e
source /opt/gow/bash-lib/utils.sh
source /opt/gow/launch-comp.sh
CORES=/home/retro/.config/retroarch/cores

gamepad_setup() {
  local D=/home/retro/.config/retroarch F=/home/retro/.config/retroarch/retroarch.cfg
  mkdir -p "$D"; touch "$F"
  kv() { local f=$1; touch "$f"; if grep -q "^$2 = " "$f"; then sed -i "s|^$2 = .*|$2 = \"$3\"|" "$f"; else echo "$2 = \"$3\"" >> "$f"; fi; }
  local AC=/home/retro/.config/retroarch/autoconfig-udev
  if [ ! -f "$AC/.retuned-v1" ]; then
    rm -rf "$AC"; mkdir -p "$AC"
    grep -l '^input_driver = "udev"' /usr/share/libretro/autoconfig/*.cfg | while IFS= read -r f; do cp "$f" "$AC/"; done
    sed 's|^input_device = .*|input_device = "Wolf DualSense (virtual) pad"|; s|^input_device_display_name = .*|input_device_display_name = "DualSense (Games)"|' \
      "/usr/share/libretro/autoconfig/Sony Interactive Entertainment DualSense Wireless Controller.cfg" > "$AC/Wolf DualSense.cfg"
    touch "$AC/.retuned-v1"
  fi
  kv "$F" joypad_autoconfig_dir "$AC"
  mkdir -p "$D/autoconfig"; cp -n "$AC"/*.cfg "$D/autoconfig/" 2>/dev/null || true
  kv "$F" input_autodetect_enable true
  kv "$F" input_joypad_driver udev
  kv "$F" input_menu_toggle_gamepad_combo 2
  kv "$F" auto_overrides_enable true
  kv "$F" notification_show_autoconfig true
  kv "$F" global_core_options false
  kv "$F" video_max_swapchain_images 2
  kv "$F" network_cmd_enable true
  kv "$F" network_cmd_port 55355
  kv "$F" savestate_auto_save true
  kv "$F" savestate_auto_load true
  kv "$F" quit_press_twice false
  local CFG; CFG=$(sed -n 's|^rgui_config_directory = "\(.*\)"|\1|p' "$F"); CFG=${CFG:-$D/config}; CFG=${CFG/#\~/\/home\/retro}
  for core in "FinalBurn Neo" "MAME 2003-Plus" "Nestopia" "Snes9x" "Genesis Plus GX" "PicoDrive" "mGBA" "Beetle NeoPop" \
              "SwanStation" "Beetle PSX HW" "PCSX-ReARMed" "Beetle Saturn" "YabaSanshiro" "PPSSPP"; do
    mkdir -p "$CFG/$core"
    printf 'input_player1_analog_dpad_mode = "1"\ninput_player2_analog_dpad_mode = "1"\ninput_player3_analog_dpad_mode = "1"\ninput_player4_analog_dpad_mode = "1"\n' > "$CFG/$core/$core.cfg"
  done
  for core in "FinalBurn Neo" "MAME 2003-Plus" "Nestopia" "Snes9x" "Genesis Plus GX" "PicoDrive" "mGBA" "Beetle NeoPop"; do
    printf 'run_ahead_enabled = "true"\nrun_ahead_frames = "1"\nrun_ahead_secondary_instance = "true"\nrun_ahead_hide_warnings = "true"\n' >> "$CFG/$core/$core.cfg"
  done
  for set in mslugx; do printf 'run_ahead_enabled = "false"\n' > "$CFG/FinalBurn Neo/$set.cfg"; done
  sed -i 's/^run_ahead_secondary_instance = .*/run_ahead_secondary_instance = "false"/' "$CFG/FinalBurn Neo/FinalBurn Neo.cfg"
  mkdir -p "$CFG/remaps/FinalBurn Neo"
  printf 'input_player1_btn_y = "8"\ninput_player1_btn_b = "1"\ninput_player1_btn_a = "0"\n' > "$CFG/remaps/FinalBurn Neo/shinobi.rmp"
  mkdir -p "$CFG/SwanStation" "$CFG/Mupen64Plus-Next" "$CFG/Flycast" "$CFG/PPSSPP"
  kv "$CFG/SwanStation/SwanStation.opt" swanstation_GPU_ResolutionScale 4
  kv "$CFG/SwanStation/SwanStation.opt" swanstation_GPU_TrueColor true
  kv "$CFG/SwanStation/SwanStation.opt" swanstation_GPU_PGXPEnable true
  kv "$CFG/Mupen64Plus-Next/Mupen64Plus-Next.opt" mupen64plus-rdp-plugin gliden64
  kv "$CFG/Mupen64Plus-Next/Mupen64Plus-Next.opt" mupen64plus-EnableNativeResFactor 0
  kv "$CFG/Mupen64Plus-Next/Mupen64Plus-Next.opt" mupen64plus-43screensize 1440x1080
  kv "$CFG/Flycast/Flycast.opt" flycast_internal_resolution 1440x1080
  printf 'input_player1_analog_dpad_mode = "1"\ninput_player2_analog_dpad_mode = "1"\n' > "$CFG/Flycast/mslug6.cfg"
  cp -f "$CFG/Flycast/Flycast.opt" "$CFG/Flycast/mslug6.opt"
  kv "$CFG/Flycast/mslug6.opt" flycast_internal_resolution 640x480
  kv "$CFG/Flycast/mslug6.opt" flycast_threaded_rendering enabled
  kv "$CFG/PPSSPP/PPSSPP.opt" ppsspp_internal_resolution 1920x1088
  local P=/home/retro/.config/PCSX2/inis/PCSX2.ini
  if [ -f "$P" ]; then
    sed -i 's|^Analog = SDL-0/Guide$|Analog = |' "$P"
    if grep -q '^upscale_multiplier' "$P"; then sed -i 's|^upscale_multiplier = .*|upscale_multiplier = 3.000000|' "$P"
    elif grep -q '^\[EmuCore/GS\]' "$P"; then sed -i '/^\[EmuCore\/GS\]/a upscale_multiplier = 3.000000' "$P"
    else printf '\n[EmuCore/GS]\nupscale_multiplier = 3.000000\n' >> "$P"; fi
  fi
  return 0
}
gamepad_setup || gow_log "Games: setup failed (continuing)"

arcade_easy() {
  local set="$1" opt="/home/retro/.config/retroarch/config/FinalBurn Neo/FinalBurn Neo.opt"
  local E=""
  case "$set" in
    1942) E="Lives=5;Difficulty=Easy" ;;
    1943) E="Difficulty=1 (Easy);Allow_Continue=Yes" ;;
    aburner2) E="Lives=4;Allow_Continue=Yes;Difficulty=Easy" ;;
    altbeast) E="Lives=240;Difficulty=Easy" ;;
    arkanoid) E="Allow_Continue=Yes;Difficulty=Easy;Lives=5" ;;
    baddudes) E="Lives=Infinite;Difficulty=Easy" ;;
    bombjack) E="Lives=5" ;;
    bublbobl) E="Difficulty=Easy;Lives=5" ;;
    commando) E="Lives=5;Difficulty=Normal" ;;
    contra) E="Lives=7;Difficulty=Easy" ;;
    ddragon) E="Difficulty=Easy;Lives=Infinite (Cheat)" ;;
    dkong) E="Lives=6" ;;
    dspirit) E="Life=3" ;;
    fantzone) E="Lives=240;Difficulty=Easy" ;;
    ffight) E="Difficulty=1 (Easiest);Difficulty_2=Easy;Lives=4;Allow_Continue=On" ;;
    forgottn) E="Difficulty=1 (Easiest)" ;;
    frogger) E="Lives=256" ;;
    galaga) E="Lives=5;Difficulty=Easy" ;;
    galaxian) E="Lives=3" ;;
    gberet) E="Lives=7;Difficulty=Easy" ;;
    ghouls) E="Difficulty=1 (Easiest);Lives=6;Allow_Continue=Yes" ;;
    gng) E="Lives=7;Difficulty=Easy" ;;
    goldnaxe) E="Difficulty=Easiest;Lives=5" ;;
    gradius3a) E="Lives=7;Difficulty=Easy" ;;
    hcastle) E="Difficulty=Easy;Strength_of_Player=Strong;Allow_Continue=Yes" ;;
    ikari) E="Lives=5;Difficulty=Easy;Allow_Continue=Yes;Game_Mode=Infinite Lives (Cheat)" ;;
    loht) E="Lives=5;Difficulty=Easy;Invulnerability=Off" ;;
    mrheli) E="Lives=4;Difficulty=Normal;Allow_Continue=Yes;Invulnerability=Off" ;;
    nemesis) E="Lives=7;Difficulty=Easy" ;;
    ninjaw) E="Allow_Continue=On;Difficulty=Easy" ;;
    outrun) E="Difficulty=Easy" ;;
    pacland) E="Lives=5;Difficulty=B (Easy)" ;;
    parodius) E="Lives=7;Difficulty=Easy" ;;
    pdrift) E="Allow_Continue=Yes;Difficulty=Easy" ;;
    raiden2) E="Difficulty=Easy;Lives=4" ;;
    rastan) E="Difficulty=Easy;Lives=6;Allow_Continue=On" ;;
    renegade) E="Lives=2;Difficulty=Easy" ;;
    robokid) E="Difficulty=Normal;Lives=5" ;;
    rtype) E="Lives=5;Difficulty=Normal;Allow_Continue=Yes;Invulnerability=Off" ;;
    s1945) E="Difficulty=Easy;Number_of_fighters=4" ;;
    sf) E="Difficulty=Easy" ;;
    sf2hf) E="Difficulty=1 (Easiest);Allow_Continue=On" ;;
    shangon) E="Difficulty=Easy" ;;
    sharrier) E="Lives=5;Difficulty=Easy" ;;
    shdancer) E="Lives=5;Difficulty=Easy" ;;
    shinobi) E="Lives=240;Difficulty=Easy" ;;
    sidearms) E="Difficulty=0 (Easiest);Lives=5;Allow_Continue=Yes" ;;
    silkworm) E="Lives=5;Difficulty=0;Allow_Continue=Yes" ;;
    starwars) E="Starting_Shields=9;Difficulty=Easy" ;;
    strider) E="Difficulty=1 (Easiest);Lives=5;Allow_Continue=On" ;;
    tfrceac) E="Lives=5;Difficulty=Easy" ;;
    thndrbld) E="Lives=5;Allow_Continue=Yes;Difficulty=Easy" ;;
    tmnt) E="Lives=5;Difficulty=Easy" ;;
    truxton) E="Difficulty=Easy;Lives=5;Allow_Continue=Yes" ;;
    twincobr) E="Difficulty=Easy;Lives=5" ;;
    unsquad) E="Difficulty=1 (Easiest);Allow_Continue=On" ;;
    vigilant) E="Lives=5;Difficulty=Normal;Allow_Continue=On;Invulnerability=Off" ;;
    vulcan) E="Lives=7;Difficulty=Easy" ;;
    yieari) E="Lives=5;Difficulty=Easy" ;;
    robocop) E="Difficulty=Easy;Player_Energy=Very High;Allow_continue=Yes;Bonus_Stage_Energy=High" ;;
    karnov) E="Difficulty=Easy;Lives=Infinite (Cheat)" ;;
    trojan) E="Lives=5;Allow_Continue=Yes" ;;
    wb3) E="Lives=5;Difficulty=Normal;Invincible_Mode=No" ;;
    bionicc) E="Lives=7;Difficulty=Easy" ;;
    trackfld) E="Lives=2;Difficulty=Easy" ;;
    hyperspt) E="Difficulty=Easy 1" ;;
    aliensyn) E="Lives=127;Timer=150;Difficulty=Easy" ;;
    asteroid) E="Lives=4" ;;
    enduror) E="Difficulty=Easy;Time_Adjust=Easy;Time_Control=Easy" ;;
    chasehq) E="Difficulty=Easy;Timer_Setting=70 Seconds;Turbos_Stocked=5;Allow_Continue=On;Damage_Cleared_at_Continue=On" ;;
    eswat) E="Time=Normal;Difficulty=Easy;Lives=4" ;;
    djboy) E="Difficulty=Easy;Lives=9" ;;
    insectx) E="Difficulty=Easy;Lives=4" ;;
    rampage) E="Difficulty=Easy" ;;
    konamigt) E="Difficulty=Easy" ;;
    kungfum) E="Difficulty=Easy;Energy_Loss=Slow;Lives=5;Invulnerability=Off" ;;
    mercs) E="Difficulty=1 (Easiest);Allow_Continue=On" ;;
    mwalk) E="Lives=3;Player_Vitality=High;Difficulty=Easy" ;;
    tnzs) E="Difficulty=Easy;Lives=5;Allow_Continue=Yes" ;;
    gaiden) E="Energy=5;Lives=4" ;;
    p47) E="Lives=5;Difficulty=Easy;Invulnerability=Off" ;;
    rbisland) E="Difficulty=Easy;Lives=4" ;;
    rallyx) E="Difficulty=3 Cars, Easy" ;;
    rambo3) E="Difficulty=Easy;Allow_Continue=On" ;;
    rthunder) E="Invulnerability=Off;Continues=6;Difficulty=Easy;Timer_value=150 secs;Lives=5" ;;
    wecleman) E="Difficulty=Easy" ;;
    invaders) E="Lives=6" ;;
    spyhunt) E="Game_Timer=1:30" ;;
    *) return 0 ;;
  esac
  mkdir -p "$(dirname "$opt")"; touch "$opt"
  local IFS=';' p k v
  for p in $E; do
    k="fbneo-dipswitch-${set}-${p%%=*}"; v="${p#*=}"
    grep -v "^$k = " "$opt" > "$opt.tmp" 2>/dev/null || true
    mv -f "$opt.tmp" "$opt" 2>/dev/null || true
    printf '%s = "%s"\n' "$k" "$v" >> "$opt"
  done
}

if [ -n "$LM_ROM" ]; then
  case "$LM_SYSTEM" in
    arcade) C=fbneo ;; naomi|dreamcast) C=flycast ;; psp) C=ppsspp ;; saturn) C=mednafen_saturn ;;
    psx) C=swanstation ;; n64) C=mupen64plus_next ;; megadrive|segacd) C=genesis_plus_gx ;; snes) C=snes9x ;;
    gba) C=mgba ;; ngpc) C=mednafen_ngp ;; nes) C=nestopia ;;
    ps2) gow_log "Games: PCSX2 $LM_ROM"; python3 /opt/gow/lm-quit.py pcsx2 >/dev/null 2>&1 & launcher "/Applications/pcsx2-emu.AppImage --appimage-extract-and-run -batch -fullscreen -nogui \"$LM_ROM\""; exit 0 ;;
  esac
  [ -n "$LM_CORE" ] && C=$LM_CORE
  if [ "$LM_SYSTEM" = arcade ]; then arcade_easy "$(basename "$LM_ROM" .zip)"; fi
  gow_log "Games: $C $LM_ROM"
  mkdir -p /home/retro/.config/retroarch/logs
  python3 /opt/gow/lm-quit.py retroarch >/dev/null 2>&1 &
  launcher "retroarch --fullscreen --verbose --log-file /home/retro/.config/retroarch/logs/last.log -L $CORES/${C}_libretro.so \"$LM_ROM\""
else
  gow_log "Launching EmulationStation-Desktop Edition"
  launcher "/Applications/esde.AppImage --appimage-extract-and-run --no-update-check"
fi
