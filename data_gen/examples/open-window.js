// Open Window: a beat with drums, bass, chords and a melody, written for Restrudel. Three rounds of four bars; the
// melody rests in the second one. How this becomes app/frontend/public/examples/open-window.mp3: see the README there.
setcpm(122/4)
stack(
  // melody
  note(`<
    [~ ~ d5 f5 g5@1.5 f5@1.5 d5]
    [c5 d5 ~ bb4 g4@2 ~ ~]
    [~ ~ d5 f5 bb5@1.5 a5@1.5 g5]
    [f#5@3 g5 a5@2 d5@6 ~@4]
  >`).sound("piano").mask("<1 0 1>/4").gain(.9).clip(1).release(.3),
  // chords
  note(`<
    [bb3,d4,f4,a4] [bb3,d4,e4,g4]
    [bb3,d4,f4,g4] [c4,f#4,a4]
  >`).struct(`<
    [~ x]*4
    [~ x ~ x@1.5 x x@1.5 x]
  >`).sound("piano").clip(.5).gain(.55),
  // bass
  note(`<
    [g1@1.5 g1@1.5 [~ g1] ~ g2 d2 f2]
    [c2@1.5 c2@1.5 [~ c2] ~ c3 g2 bb2]
    [eb2@1.5 eb2@1.5 [~ eb2] ~ eb3 bb2 d3]
    [d2@1.5 d2@1.5 [~ d2] ~ d3 a2 c3]
  >`).sound("sawtooth").lpf(700).lpenv(1).decay(.3).sustain(.5).release(.08).gain(.75),
  // drums
  s("sbd*4").gain(1),
  s("~ snare_modern:12 ~ snare_modern:12").gain(.7),
  s("[hihat:6 ~ hihat:4 hihat:4]*4").gain(.45)
)
