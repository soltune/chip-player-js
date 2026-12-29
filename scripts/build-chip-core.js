const { spawn, execSync } = require('child_process');
const fs = require('fs');
const chalk = require('chalk');
const paths = require('../config/paths');
const path = require('path');

/**
 * Compile the C libraries with emscripten.
 */
const chipModules = [
  {
    name: 'visualizer',
    enabled: true,
    sourceFiles: [
      'src/showcqtbar.c',
    ],
    exportedFunctions: [
      // ---- Visualizer functions: ----
      '_cqt_init',
      '_cqt_calc',
      '_cqt_render_line',
      '_cqt_bin_to_freq',
    ],
    flags: [],
  },
  {
    // TODO: decouple from libADLMIDI and fluidlite,
    //       see also ../src/players/MIDIPlayer.js:207.
    name: 'player',
    enabled: true,
    sourceFiles: [
      'src/tinyplayer.c',
    ],
    exportedFunctions: [
      // ---- Tiny player functions: ----
      // '_tp_write_audio',
      // '_tp_open',
      '_tp_init',
      '_tp_unload_soundfont',
      '_tp_load_soundfont',
      '_tp_add_soundfont',
      // '_tp_stop',
      // '_tp_seek',
      // '_tp_set_speed',
      // '_tp_get_duration_ms',
      // '_tp_get_position_ms',
      '_tp_set_reverb',
      '_tp_get_polyphony',
      '_tp_set_polyphony',
      '_tp_get_channel_in_use',
      '_tp_get_channel_program',
      '_tp_set_channel_mute',
      '_tp_set_bank',
      '_tp_set_synth_engine',
      '_tp_set_ch10_melodic',
      '_tp_get_fluid_synth',
      // ---- MIDI synth functions: ----
      '_tp_note_on',
      '_tp_note_off',
      '_tp_program_change',
      '_tp_pitch_bend',
      '_tp_control_change',
      '_tp_channel_pressure',
      '_tp_render',
      '_tp_panic',
      '_tp_panic_channel',
      '_tp_reset',
    ],
    flags: [],
  },
  {
    name: 'gme',
    enabled: true,
    sourceFiles: [
      // Side-by-side clone of mmontag/game-music-emu (in-tree subtree lacks gme_disable_echo).
      // Fork: copy our game-music-emu/gme/blargg_config.h into the clone before building
      // to keep hes/kss/sgc enabled. See scripts/build-libs.sh.
      '../game-music-emu/build/gme/libgme.a',
    ],
    exportedFunctions: [
      '_gme_open_data',
      '_gme_play',
      '_gme_delete',
      '_gme_mute_voices',
      '_gme_track_count',
      '_gme_track_ended',
      '_gme_voice_count',
      '_gme_track_info',
      '_gme_free_info',
      '_gme_start_track',
      '_gme_open_data',
      '_gme_ignore_silence',
      '_gme_set_tempo',
      '_gme_seek_scaled', // seek_scaled and tell_scaled exist in
      '_gme_tell_scaled', // github.com/mmontag/game-music-emu fork
      '_gme_set_fade',
      '_gme_voice_name',
      '_gme_set_stereo_depth',
      '_gme_disable_echo',
      '_gme_enable_accuracy',
    ],
    flags: [
      '-DHAVE_ZLIB_H',    // used by game_music_emu for vgz and lazyusf2 for psf
      '-DHAVE_STDINT_H',
    ],
  },
  {
    name: 'libxmp',
    enabled: true,
    sourceFiles: [
      // 'libxmp/lib/libxmp.a', // full libxmp build
      // 'libxmp/libxmp-lite-stagedir/lib/libxmp-lite.a',
      // Side-by-side clone (in-tree subtree is 4.5.0; xmp_seek_time_frame needs 4.7+).
      '../libxmp/build/libxmp-lite.a',
    ],
    exportedFunctions: [
      '_xmp_create_context',
      '_xmp_start_player',
      '_xmp_play_buffer',
      '_xmp_get_frame_info',
      '_xmp_end_player',
      '_xmp_inject_event',
      '_xmp_get_module_info',
      '_xmp_get_format_list',
      '_xmp_stop_module',
      '_xmp_restart_module',
      '_xmp_seek_time',
      '_xmp_seek_time_frame', // accurate seeking introduced in libxmp 4.7.0
      '_xmp_channel_mute',
      '_xmp_get_player',
      '_xmp_load_module_from_memory',
      '_xmp_set_player',
      '_xmp_set_tempo_factor',
    ],
    flags: [],
  },
  {
    name: 'libvgm',
    enabled: true,
    sourceFiles: [
      // Side-by-side clone (the in-tree libvgm subtree is a stale snapshot that
      // lacks symbols required by libvgm-wrapper.cpp, e.g. PLR_DEV_INFO.parentIdx).
      '../libvgm/build/bin/libvgm-emu.a',
      '../libvgm/build/bin/libvgm-utils.a',
      '../libvgm/build/bin/libvgm-player.a',
      'src/bindings/libvgm-wrapper.cpp',
    ],
    exportedFunctions: [
      '_lvgm_init',
      '_lvgm_load_data',
      '_lvgm_start',
      '_lvgm_stop',
      '_lvgm_render',
      '_lvgm_get_position_ms',
      '_lvgm_get_duration_ms',
      '_lvgm_get_metadata',
      '_lvgm_get_voice_count',
      '_lvgm_get_voice_name',
      '_lvgm_get_voice_chip_name',
      '_lvgm_get_voice_mask',
      '_lvgm_set_voice_mask',
      '_lvgm_seek_ms',
      '_lvgm_set_playback_speed',
      '_lvgm_get_playback_speed',
      '_lvgm_set_yrw801_rom_path',
      '_lvgm_set_enhanced_stereo',
      '_lvgm_set_indefinite_playback',
      '_lvgm_get_indefinite_playback',
      '_lvgm_reset',
    ],
    flags: [
      '-I../libvgm',
    ],
  },
  {
    name: 'libkss',
    enabled: true,
    sourceFiles: [
      // Side-by-side clone (https://github.com/digital-sound-antiques/libkss, main).
      // Used for .mgs playback via the bundled MGSDRV driver; .kss stays on gme.
      '../libkss/build/libkss.a',
      '../libkss/build/modules/emu2149/libemu2149.a',
      '../libkss/build/modules/emu2212/libemu2212.a',
      '../libkss/build/modules/emu2413/libemu2413.a',
      '../libkss/build/modules/emu76489/libemu76489.a',
      '../libkss/build/modules/emu8950/libemu8950.a',
      '../libkss/build/modules/kmz80/libkmz80.a',
      'src/bindings/libkss-wrapper.cpp',
    ],
    exportedFunctions: [
      '_lkss_init',
      '_lkss_load_data',
      '_lkss_stop',
      '_lkss_render',
      '_lkss_get_position_ms',
      '_lkss_seek_ms',
      '_lkss_get_stop_flag',
      '_lkss_get_loop_count',
      '_lkss_get_title',
      '_lkss_get_mgs_text',
      '_lkss_get_fmpac',
      '_lkss_get_msx_audio',
      '_lkss_get_sn76489',
      '_lkss_set_channel_mask',
      '_lkss_get_channel_mask',
    ],
    flags: [
      '-I../libkss/src',
      '-I../libkss/modules',
    ],
  },
  {
    name: 'fluidlite',
    enabled: true,
    sourceFiles: [
      // Side-by-side clone (the in-tree fluidlite subtree lacks
      // fluid_synth_get_active_voice_count). For SF3 soundfont support,
      // configure with -DENABLE_SF3=YES -DSTB_VORBIS=YES (see README).
      '../FluidLite/build/libfluidlite.a',
    ],
    exportedFunctions: [
      '_new_fluid_settings',
      '_new_fluid_synth',
      '_fluid_settings_setint',
      '_fluid_settings_setnum',
      '_fluid_settings_setstr',
      '_fluid_synth_set_interp_method',
      '_fluid_synth_sfload',
      '_fluid_synth_noteon',
      '_fluid_synth_noteoff',
      '_fluid_synth_all_notes_off',
      '_fluid_synth_all_sounds_off',
      '_fluid_synth_write_float',
      '_fluid_synth_set_reverb',
      '_fluid_synth_set_reverb_on',
      '_fluid_synth_set_chorus',
      '_fluid_synth_set_chorus_on',
      '_fluid_synth_get_polyphony',
      '_fluid_synth_set_polyphony',
      '_fluid_synth_bank_select',
      '_fluid_synth_get_active_voice_count',
    ],
    flags: [],
  },
  {
    name: 'libADLMIDI',
    enabled: true,
    sourceFiles: [
      'chips/dosbox_opl2.cpp', // the DOSBox core also serves OPL2 mode
      'chips/dosbox_opl3.cpp',
      'chips/dosbox/dbopl.cpp',
      'wopl/wopl_file.c',
      'inst_db.cpp',
      'adlmidi.cpp',
      'adlmidi_load.cpp',
      'adlmidi_midiplay.cpp',
      'adlmidi_opl3.cpp',
      'adlmidi_private.cpp',
      'models/model_ail.c',
      'models/model_apogee.c',
      'models/model_dmx.c',
      'models/model_generic.c',
      'models/model_hmi_sos.c',
      'models/model_msadlib.c',
      'models/model_oconnell.c',
      'models/model_win9x.c',
    ].map(file => 'libADLMIDI/src/' + file),
    exportedFunctions: [
      '_adl_init',
      '_adl_panic',
      '_adl_generate',
      '_adl_getBankNames',
      '_adl_getBanksCount',
      '_adl_setBank',
      '_adl_getNumChips',
      '_adl_setNumChips',
      '_adl_setSoftPanEnabled',
      '_adl_rt_controllerChange',
      '_adl_rt_channelAfterTouch',
      '_adl_rt_noteOff',
      '_adl_rt_noteOn',
      '_adl_rt_patchChange',
      '_adl_rt_pitchBend',
      '_adl_rt_resetState',
    ],
    flags: [
      '-IlibADLMIDI/include',
      '-DBWMIDI_DISABLE_XMI_SUPPORT',
      '-DBWMIDI_DISABLE_MUS_SUPPORT',
      '-DADLMIDI_DISABLE_MIDI_SEQUENCER',
      '-DADLMIDI_DISABLE_NUKED_EMULATOR',
      '-DADLMIDI_DISABLE_JAVA_EMULATOR',
      '-DADLMIDI_DISABLE_OPAL_EMULATOR',
      '-DADLMIDI_DISABLE_ESFMU_EMULATOR',
      '-DADLMIDI_DISABLE_MAME_OPL2_EMULATOR',
      '-DADLMIDI_DISABLE_YMFM_EMULATOR',
      // '-DADLMIDI_DISABLE_DOSBOX_EMULATOR', // DOSBOX is recommended OPL3 core
    ],
  },
  {
    name: 'v2m',
    enabled: true,
    sourceFiles: [
      'ronan.cpp',
      'v2mplayer.cpp',
      'v2mconv.cpp',
      'synth_core.cpp',
      'sounddef.cpp',
      'v2mwrapper.cpp',
    ].map(file => 'farbrausch-v2m/' + file),
    exportedFunctions: [
      '_v2m_open',
      '_v2m_write_audio',
      '_v2m_get_position_ms',
      '_v2m_get_duration_ms',
      '_v2m_seek_ms',
      '_v2m_set_speed',
      '_v2m_close',
    ],
    flags: [
      '-fno-asynchronous-unwind-tables',
      '-fno-stack-protector',
      '-ffunction-sections',
      '-fdata-sections',
      '-DRONAN',
      
    ],
  },
  {
    name: 'n64',
    enabled: true,
    sourceFiles: [
      'psflib/libpsflib.a',
      'lazyusf2/build/liblazyusf2.a',
      'src/bindings/lazyusf2-wrapper.cpp',
    ],
    exportedFunctions: [
      '_n64_load_file',
      '_n64_get_duration_ms',
      '_n64_get_position_ms',
      '_n64_seek_ms',
      '_n64_render_audio',
      '_n64_set_indefinite_playback',
      '_n64_get_indefinite_playback',
      '_n64_shutdown',
    ],
    flags: [
      '-Ipsflib',
      '-Ilazyusf2',
      '-DEMU_COMPILE',
      '-DEMU_LITTLE_ENDIAN',
      '-DNO_DEBUG_LOGS',
      '-Wno-pointer-sign',
      '-fno-strict-aliasing',
    ],
  },
  {
    name: 'gsf',
    enabled: false, // Fork: .gsf/.minigsf are played by GBAPlayer (module 'gba' below), not upstream's viogsf
    sourceFiles: [
      '../libgsf/build/libviogsf.a',
      'src/bindings/gsf-wrapper.cpp',
    ],
    exportedFunctions: [
      '_gsf_load_file',
      '_gsf_get_duration_ms',
      '_gsf_get_position_ms',
      '_gsf_seek_ms',
      '_gsf_render_audio',
      '_gsf_set_indefinite_playback',
      '_gsf_get_indefinite_playback',
      '_gsf_set_channel_mask',
      '_gsf_get_channel_mask',
      '_gsf_set_speed',
      '_gsf_get_speed',
      '_gsf_get_driver_type',
      '_gsf_get_track_count',
      '_gsf_set_track_mask',
      '_gsf_get_track_mask',
      '_gsf_get_track_type',
      '_gsf_get_track_name',
      '_gsf_has_dmg_channels',
      '_gsf_shutdown',
    ],
    flags: [
      '-Ipsflib',
      '-I../libgsf',
      '-DEMU_COMPILE',
      '-DEMU_LITTLE_ENDIAN',
      '-DNO_DEBUG_LOGS',
      '-Wno-pointer-sign',
      '-fno-strict-aliasing',
    ],
  },
  {
    name: 's98',
    enabled: true,
    sourceFiles: [
      'src/device/mame/fmopl.c',
      'src/device/mame/ymf262.c',
      'src/device/emu2413/emu2413.c',
      'src/device/fmgen/file.cpp',
      'src/device/fmgen/fmgen.cpp',
      'src/device/fmgen/fmtimer.cpp',
      'src/device/fmgen/opm.cpp',
      'src/device/fmgen/fmgen_opna.cpp',
      'src/device/fmgen/psg.cpp',

      'src/device/s98mame.cpp',
      'src/device/s98fmgen.cpp',
      'src/device/s98opll.cpp',
      'src/device/s98sng.cpp',
      'src/device/s_logtbl.c',
      'src/device/s_sng.c',
      'src/m_s98.cpp',
      'emscripten/s98_adapter.cpp',
    ].map(file => 'webS98/' + file),
    exportedFunctions: [
      '_s98_load_file',
      '_s98_teardown',
      '_s98_get_current_position',
      '_s98_seek_position',
      '_s98_get_max_position',
      '_s98_get_track_info',
      '_s98_get_sample_rate',
      '_s98_get_audio_buffer',
      '_s98_get_audio_buffer_length',
      '_s98_compute_audio_samples',
      '_s98_get_device_count',
      '_s98_get_device_name',
      '_s98_set_channel_mask',
      '_s98_set_volumes',

    ],
    flags: [
      '-DEMSCRIPTEN',
      '-IwebS98/src/',
      '-IwebS98/src/device',
      // Namespace webS98's emu2413 away from libvgm's copy (same symbol names).
      '-include', 'webS98/src/device/emu2413/emu2413_ns.h',
    ],
  },
  {
    name: 'pmd',
    enabled: true,
    sourceFiles: [
      // 'pmdmini/src/fmgen/file.cpp',  // same as webS98
      // 'pmdmini/src/fmgen/fmgen.cpp',
      // 'pmdmini/src/fmgen/fmtimer.cpp',
      // 'pmdmini/src/fmgen/opm.cpp',
      // 'pmdmini/src/fmgen/opna.cpp',
      // 'pmdmini/src/fmgen/psg.cpp',
      'pmdmini/src/pmdwin/opnaw.cpp',
      'pmdmini/src/pmdwin/p86drv.cpp',
      'pmdmini/src/pmdwin/pmdwin.cpp',
      'pmdmini/src/pmdwin/ppsdrv.cpp',
      'pmdmini/src/pmdwin/ppz8l.cpp',
      'pmdmini/src/pmdwin/table.cpp',
      'pmdmini/src/pmdwin/util.cpp',
      'pmdmini/src/pmdmini.c',

      // 'mdxmini/src/mdx2151.c',
      // 'mdxmini/src/mdxfile.c',
      // 'mdxmini/src/mdxmini.c',
      // 'mdxmini/src/mdxmml_ym2151.c',
      // 'mdxmini/src/pcm8.c',
      // 'mdxmini/src/pdxfile.c',
      // 'mdxmini/src/ym2151.c',
      'emscripten/mdx_adapter.cpp'
    ].map(file => 'webMDX/' + file),
    exportedFunctions: [
      '_pmd_load_file',
      '_pmd_teardown',
      '_pmd_get_current_position',
      '_pmd_seek_position',
      '_pmd_get_max_position',
      '_pmd_get_track_info',
      '_pmd_get_sample_rate',
      '_pmd_get_audio_buffer',
      '_pmd_get_audio_buffer_length',
      '_pmd_compute_audio_samples',
      '_pmd_has_loop',
      '_pmd_set_rhythm_with_ssg',
      '_pmd_set_usepps',
      '_pmd_get_pcm_filenames',
      '_pmd_reload_pcm',
      '_pmd_get_voices',
      '_pmd_set_voices',
    ],
    flags: [
      '-DHAVE_ZLIB_H',
      '-DEMSCRIPTEN',
      '-IwebS98/src/device/fmgen',
      '-IwebMDX/mdxmini/src/',
    ],
  },
  {
    name: 'fmp',
    enabled: true,
    sourceFiles: [
      'fmplayer/fmdriver/fmdriver_fmp.c',
      'fmplayer/fmdriver/fmdriver_common.c',
      'fmplayer/fmdriver/ppz8.c',
      'fmplayer/common/fmplayer_work_opna.c',
      // 'fmplayer/common/fmplayer_file.c',
      'fmplayer/libopna/opna.c',
      'fmplayer/libopna/opnafm.c',
      'fmplayer/libopna/opnaadpcm.c',
      'fmplayer/libopna/opnatimer.c',
      'fmplayer/libopna/opnadrum.c',
      'fmplayer/libopna/opnassg.c',
      'fmplayer/libopna/opnassg-sinc-c.c',
      'fmplayer_wrapper.cpp',
    ].map(file => 'fmplayer/' + file),
    exportedFunctions: [
      '_fmp_get_sample_rate',
      '_fmp_load_file',
      '_fmp_teardown',
      '_fmp_get_audio_buffer',
      '_fmp_get_audio_buffer_length',
      '_fmp_compute_audio_samples',
      '_fmp_get_current_position',
      '_fmp_get_max_position',
      '_fmp_has_loop',
      '_fmp_get_pcm_filenames',
      '_fmp_load_pvi',
      '_fmp_load_ppz',
      '_fmp_get_track_info',
      '_fmp_set_mask',
      '_fmp_get_mask',
    ],
    flags: [
      '-Ifmplayer/fmplayer',
    ],
  },
  {
    name: 'psf',
    enabled: true,
    sourceFiles: [
      'Core/psx.c',
      'Core/ioptimer.c',
      'Core/iop.c',
      'Core/bios.c',
      'Core/r3000dis.c',
      'Core/r3000asm.c',
      'Core/r3000.c',
      'Core/vfs.c',
      'Core/spucore.c',
      'Core/spu.c',
      'Core/mkhebios.c',
      // 'psflib/psf2fs.c',
      // 'psflib/psflib.c', // replaced to psflib/libpsflib.a
      'emscripten/heplug.c',
      'emscripten/psx_adapter.cpp',
    ].map(file => 'webpsx/' + file),
    exportedFunctions: [
      '_psf2fs_create',
      '_psf_setup',
      '_psf_init',
      '_psf_teardown',
      '_psf_get_current_position',
      '_psf_seek_position',
      '_psf_get_max_position',
      '_psf_get_track_info',
      '_psf_get_sample_rate',
      '_psf_get_audio_buffer',
      '_psf_get_audio_buffer_length',
      '_psf_compute_audio_samples',
      '_psf_get_psf_version',
      '_psf_set_mask',
      '_psf_set_reverb',
    ],
    flags: [
      '-DHAVE_ZLIB_H',
      '-DEMSCRIPTEN',
      '-Iwebpsx/Core',
      // '-Iwebpsx/psflib',
      '-DEMU_COMPILE',
      '-DEMU_LITTLE_ENDIAN',
      '-DBUILTIN_HEBIOS', // build-in bios enabled
    ],
  },
  {
    name: 'nds',
    enabled: true,
    sourceFiles: [
      // 'psflib/psflib.c', // replaced to psflib/libpsflib.a
      // 'psflib/psf2fs.c',
      'vio2sf/desmume/arm_instructions.c',
      'vio2sf/desmume/armcpu.c',
      'vio2sf/desmume/barray.c',
      'vio2sf/desmume/nds_bios.c',
      'vio2sf/desmume/cp15.c',
      'vio2sf/desmume/FIFO.c',
      'vio2sf/desmume/GPU.c',
      'vio2sf/desmume/isqrt.c',
      'vio2sf/desmume/matrix.c',
      'vio2sf/desmume/mc.c',
      'vio2sf/desmume/MMU.c',
      'vio2sf/desmume/NDSSystem.c',
      'vio2sf/desmume/resampler.c',
      'vio2sf/desmume/rtc.c',
      'vio2sf/desmume/state.c',
      'vio2sf/desmume/thumb_instructions.c',
      'vio2sf/desmume/nds_spu.cpp',
      'emscripten/twosfplug.cpp',
      'emscripten/nds_adapter.cpp',
    ].map(file => 'webDS/' + file),
    exportedFunctions: [
      '_nds_setup',
      '_nds_init',
      '_nds_teardown',
      '_nds_get_current_position',
      '_nds_seek_position',
      '_nds_get_max_position',
      '_nds_get_track_info',
      '_nds_get_sample_rate',
      '_nds_get_audio_buffer',
      '_nds_get_audio_buffer_length',
      '_nds_compute_audio_samples',
      '_nds_set_mask',
      '_nds_get_mask',
      '_nds_set_interpolation',
      '_nds_get_interpolation',
    ],
    flags: [
      '-DEMSCRIPTEN',
      '-DHAVE_ZLIB_H',
      '-Wno-register', // vio2sf C sources are compiled as C++17 by the single em++ invocation
      '-IwebDS/vio2sf/desmume/',
      // '-IwebDS/psflib',
    ],
  },
  {
    name: 'gba',
    enabled: true,
    sourceFiles: [
      'libwebgsf.a',
      'gsfplug.cpp',
      'gsf_adapter.cpp',
    ].map(file => 'webGSF/emscripten/' + file),
    exportedFunctions: [
      '_gba_init',
      '_gba_teardown',
      '_gba_get_current_position',
      '_gba_seek_position',
      '_gba_get_max_position',
      '_gba_get_track_info',
      '_gba_get_sample_rate',
      '_gba_get_audio_buffer',
      '_gba_get_audio_buffer_length',
      '_gba_compute_audio_samples',
      '_gba_set_mask',
      '_gba_set_hle_audio',
      '_mCoreFindVF',
    ],
    flags: [
      '-DEMSCRIPTEN',
      '-DHAVE_ZLIB_H',
      '-DHAVE_CRC32 ',
      '-DMINIMAL_CORE=3',
      '-DDISABLE_THREADING',
      // '-DM_CORE_GB',
      '-DM_CORE_GBA',
      '-IwebGSF/mgba/include',
      '-Ipsflib',
    ],
  },
  {
    name: 'mdx',
    enabled: true,
    sourceFiles: [
      'mdxmini/src/mdxmini.c',
      'mdxmini/src/mdx2151.c',
      'mdxmini/src/mdxmml_ym2151.c',
      'mdxmini/src/mdxfile.c',
      'mdxmini/src/nlg.c',
      'mdxmini/src/pcm8.c',
      'mdxmini/src/pdxfile.c',
      'mdxmini/src/ym2151.c', // TODO(montag): unify with gme; slightly different versions
    ],
    exportedFunctions: [
      '_mdx_set_rate',
      '_mdx_set_dir',
      '_mdx_open',
      '_mdx_close',
      '_mdx_next_frame',
      '_mdx_frame_length',
      '_mdx_calc_sample',
      '_mdx_calc_log',
      '_mdx_get_title',
      '_mdx_get_length',
      '_mdx_get_length_ms',
      '_mdx_set_max_loop',
      '_mdx_get_tracks',
      '_mdx_get_current_notes',
      '_mdx_set_speed',
      '_mdx_get_position_ms',
      '_mdx_set_position_ms',
      '_mdx_create_context',
      '_mdx_get_pdx_filename',
      '_mdx_get_track_name',
      '_mdx_get_track_mask',
      '_mdx_set_track_mask',
    ],
    flags: [],
  },
  {
    name: 'libsidplayfp',
    enabled: true,
    sourceFiles: [
      '../libsidplayfp/src/.libs/libsidplayfp.a',
      'src/bindings/libsidplayfp-wrapper.cpp',
    ],
    exportedFunctions: [
      '_sid_init',
      '_sid_load_data',
      '_sid_get_song_md5',
      '_sid_render',
      '_sid_set_speed',
      '_sid_get_duration_ms',
      '_sid_get_position_ms',
      '_sid_set_position_ms',
      '_sid_set_voice_mask',
      '_sid_get_num_subtunes',
      '_sid_get_subtune',
      '_sid_set_subtune',
      '_sid_stop',
      // 'sidGetVoiceGroups' through Embind
    ],
    flags: [
      '-I../libsidplayfp/src',
      '-lembind',
    ],
  },
];

const compiler = process.env.EMPP_BIN || 'em++';
const jsOutFile = 'src/chip-core.js';
const wasmOutFile = 'src/chip-core.wasm';
const wasmDir = paths.appPublic;
const wasmMapOutFile = wasmOutFile + '.map';
const wasmMapDir = path.resolve(paths.appPublic, '..');
const runtimeMethods = [
  'ALLOC_NORMAL',
  'FS',
  'UTF8ToString',
  'HEAPU8',
  'HEAPF32',
  // Fork: wothke-style players (S98/FMP/PMD/PSF/NDS/GBA) read via HEAP16/HEAP32.
  'HEAP16',
  'HEAP32',
  'stringToNewUTF8',
  'ccall',
  'getValue',
  'setValue',
];
const exportedFns = [
  '_malloc',
  '_free',
].concat(...chipModules.filter(m => m.enabled).map(m => m.exportedFunctions));
const sourceFiles = [].concat(...chipModules.filter(m => m.enabled).map(m => m.sourceFiles));
const moduleFlags = [].concat(...chipModules.filter(m => m.enabled).map(m => m.flags));

const flags = [
  /**
   * Build flags for Emscripten 5. Last updated Apr 11, 2026.
   */
  // '--closure', '1',          // causes TypeError: lib.FS.mkdir is not a function
  // '--llvm-lto', '3',
  // '--clear-cache',        // sometimes Emscripten cache gets "poisoned"
  // '--no-heap-copy',
  '-s', 'EXPORTED_FUNCTIONS=[' + exportedFns.join(',') + ']',
  '-s', 'EXPORTED_RUNTIME_METHODS=[' + runtimeMethods.join(',') + ']',
  '-s', 'ALLOW_MEMORY_GROWTH=1',
  '-s', 'ASSERTIONS=0',      // assertions increase runtime size about 100K
  // Fork: -flto removed. LTO miscompiles the legacy mdxmini/pmdwin code
  // ("memory access out of bounds" in mdx_open/pmd_load_file at -Oz -flto).
  // Fork: legacy engine code (pmdwin etc.) relies on signed-overflow wrapping;
  // without -fwrapv, -Oz miscompiles it into out-of-bounds heap writes.
  '-fwrapv',
  // '-s', 'NO_DISABLE_EXCEPTION_CATCHING',
  '-s', 'MALLOC="emmalloc"', // Use the smaller allocator
  '-s', 'STACK_OVERFLOW_CHECK=0', // Disable runtime stack checks for size
  '-s', 'MODULARIZE=1',
  '-s', 'EXPORT_NAME=CHIP_CORE',
  '-s', 'ENVIRONMENT=web',
  '-s', 'USE_ZLIB=1',
  '-s', 'EXPORT_ES6=1',
  // '-s', 'LEGACY_VM_SUPPORT=1',
  // '-s', 'INITIAL_MEMORY=33554432', // 32MB initial memory; can grow with ALLOW_MEMORY_GROWTH
  '-s', 'INITIAL_MEMORY=65536000', // 64MB initial memory
  '-s', 'WASM_BIGINT',       // support passing 64 bit integers to/from JS
  // Fork: restore the pre-Emscripten-4 stack size. The default shrank to 64KB,
  // which overflows in fmp/pmdwin/mdxmini/vio2sf (memory access out of bounds).
  '-s', 'STACK_SIZE=5242880',
  '-lidbfs.js',
  '-Oz',                     // set to O0 for fast compile during development
  '-o', jsOutFile,
  /**
   * WASM Source Maps
   */
  // '-g',                      // include DWARF debug symbols. Increases size ~2.5x
  // '-gsource-map=inline',
  /**
   * Warnings/misc.
   */
  '-Qunused-arguments',
  '-Wno-deprecated',
  '-Wno-logical-op-parentheses',
  '-Wno-c++11-extensions',
  '-Wno-inconsistent-missing-override',
  '-Wno-c++11-narrowing',
  '-std=c++17',

  ...moduleFlags,
];

console.log('Compiling to %s...', jsOutFile);
console.log(`Invocation:\n${compiler} ${chalk.blue(flags.join(' '))} ${chalk.gray(sourceFiles.join(' '))}\n`);
const preJs = `/*eslint-disable*/`;
const args = [].concat(flags, sourceFiles);
const build_proc = spawn(compiler, args, {stdio: 'inherit'});
build_proc.on('exit', function (code) {
  if (code === 0) {
    console.log(`Built ${wasmOutFile}.`);
    // Don't use --pre-js because it can get stripped out by closure.
    // Fork: use fs instead of a shell heredoc; the ES6 runtime contains
    // \`${...}\` sequences that the shell would expand/corrupt.
    console.log('Prepending %s: %s', jsOutFile, preJs.trim());
    fs.writeFileSync(jsOutFile, preJs + '\n' + fs.readFileSync(jsOutFile, 'utf8'));
  }
});
