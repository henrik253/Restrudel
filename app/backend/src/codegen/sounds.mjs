// sounds.mjs — which sound of the page plays what was heard? The tables between General MIDI
// (what a model says) and Strudel (what our page has). A sound that the page does not have
// is silent, so every number has one here.

/** A TR-909 has these drums. Whatever else was heard becomes the most similar one: no drum may be silent. */
const DRUMS = {
  bd: [35, 36],
  sd: [38, 40],
  rim: [31, 32, 33, 34, 37, 56, 58, 67, 68, 71, 72, 75, 76, 77, 85], // sticks, cowbell, claves, woodblocks
  cp: [28, 39],
  hh: [42, 44, 54, 69, 70, 73, 74, 82, 83], // tambourine, shaker, maracas
  oh: [46],
  lt: [41, 43, 64, 86, 87],
  mt: [45, 47, 61, 63, 66, 78, 79], // bongos and congas are toms
  ht: [48, 50, 60, 62, 65],
  cr: [49, 52, 55, 57, 84],
  rd: [51, 53, 59, 80, 81], // the triangle rings like a ride
};
const NAME = new Map(Object.entries(DRUMS).flatMap(([name, numbers]) => numbers.map((number) => [number, name])));
export const BANK = 'RolandTR909';

/** The drum for a General MIDI number. */
export const drumFor = (number) => NAME.get(number) ?? 'rim';

/** An instrument without a number is a synth: that is the music this is for. */
export const DEFAULT_PROGRAM = 80;

/**
 * The 96 instruments that a model can name, in the order of General MIDI, eight in a row. Where the page has a
 * recording or a synth of its own, that one; else the one from the sound fonts. The other way round it is
 * data_gen/instruments.json, from which a model learns what it hears.
 */
const INSTRUMENTS = `
  piano piano gm_epiano1 piano gm_epiano1 gm_epiano2 gm_harpsichord gm_clavinet
  gm_celesta glockenspiel gm_music_box vibraphone marimba gm_xylophone gm_tubular_bells gm_dulcimer
  gm_drawbar_organ gm_percussive_organ gm_rock_organ gm_church_organ gm_reed_organ gm_accordion harmonica gm_bandoneon
  gm_acoustic_guitar_nylon gm_acoustic_guitar_steel gm_electric_guitar_jazz gm_electric_guitar_clean gm_electric_guitar_muted gm_overdriven_guitar gm_distortion_guitar gm_guitar_harmonics
  gm_acoustic_bass gm_electric_bass_finger gm_electric_bass_pick gm_fretless_bass gm_slap_bass_1 gm_slap_bass_2 gm_synth_bass_1 gm_synth_bass_2
  gm_violin gm_viola gm_cello gm_contrabass gm_tremolo_strings gm_pizzicato_strings gm_orchestral_harp timpani
  gm_string_ensemble_1 gm_string_ensemble_2 gm_synth_strings_1 gm_synth_strings_2 gm_choir_aahs gm_voice_oohs gm_synth_choir gm_orchestra_hit
  gm_trumpet gm_trombone gm_tuba gm_muted_trumpet gm_french_horn gm_brass_section gm_synth_brass_1 gm_synth_brass_2
  gm_soprano_sax gm_alto_sax gm_tenor_sax gm_baritone_sax gm_oboe gm_english_horn gm_bassoon gm_clarinet
  gm_piccolo gm_flute gm_recorder gm_pan_flute gm_blown_bottle gm_shakuhachi gm_whistle ocarina
  square sawtooth gm_lead_3_calliope gm_lead_4_chiff gm_lead_5_charang gm_lead_6_voice gm_lead_7_fifths gm_lead_8_bass_lead
  gm_pad_new_age gm_pad_warm gm_pad_poly gm_pad_choir gm_pad_bowed gm_pad_metallic gm_pad_halo gm_pad_sweep
`
  .trim()
  .split(/\s+/);
/** The two that a model has for people who sing. General MIDI has other instruments there. */
const SINGERS = { 100: 'gm_voice_oohs', 101: 'gm_choir_aahs' };

/** The sound for a General MIDI program, counted from 0. */
export const soundFor = (program) => INSTRUMENTS[program] ?? SINGERS[program] ?? INSTRUMENTS[DEFAULT_PROGRAM];
