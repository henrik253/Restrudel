// Für Elise (Ludwig van Beethoven, WoO 59), the first 22 bars without the repeat: the theme, the middle part and the
// theme again. The notes are the ones of the score. One cycle is one bar of 3/8 and begins with the upbeat, so eight
// cycles are exactly three bars of 4/4 (10 seconds): the grid that the converter can write down.
// How this becomes app/frontend/public/examples/fur-elise-piano.mp3: see the README there.
setcpm(48)
stack(
  note(`<
    [e5 d#5 e5 d#5 e5 b4]
    [d5 c5 a4@2 ~ c4]
    [e4 a4 b4@2 ~ e4]
    [g#4 b4 c5@2 ~ e4]
    [e5 d#5 e5 d#5 e5 b4]
    [d5 c5 a4@2 ~ c4]
    [e4 a4 b4@2 ~ e4]
    [c5 b4 a4@2 ~ b4]
    [c5 d5 e5@3 g4]
    [f5 e5 d5@3 f4]
    [e5 d5 c5@3 e4]
    [d5 c5 b4@2 ~ e4]
    [e5 ~ ~ e5 e6 ~]
    [~ d#5 e5@2 ~ d#5]
    [e5 d#5 e5 d#5 e5 b4]
    [d5 c5 a4@2 ~ c4]
    [e4 a4 b4@2 ~ e4]
    [g#4 b4 c5@2 ~ e4]
    [e5 d#5 e5 d#5 e5 b4]
    [d5 c5 a4@2 ~ c4]
    [e4 a4 b4@2 ~ e4]
    [c5 b4 a4@4]
  >`).gain("<.8 .85 .9 .9 .8 .85 .9 .85 .9 .95 .95 .9 .85 .75>/1").clip(1.3).release(.35),
  note(`<
    ~
    [~ ~ a2 e3 a3 ~]
    [~ ~ e2 e3 g#3 ~]
    [~ ~ a2 e3 a3 ~]
    ~
    [~ ~ a2 e3 a3 ~]
    [~ ~ e2 e3 g#3 ~]
    [~ ~ a2 e3 a3 ~]
    [~ ~ c3 g3 c4 ~]
    [~ ~ g2 g3 b3 ~]
    [~ ~ a2 e3 a3 ~]
    [~ ~ e2 e3 e4 ~]
    [~ e4 e5 ~ ~ d#5]
    [e5 ~ ~ d#5 e5 ~]
    ~
    [~ ~ a2 e3 a3 ~]
    [~ ~ e2 e3 g#3 ~]
    [~ ~ a2 e3 a3 ~]
    ~
    [~ ~ a2 e3 a3 ~]
    [~ ~ e2 e3 g#3 ~]
    [~ ~ a2 e3 a3@2]
  >`).gain(.7).clip(2.5).release(.4)
).sound("piano").room(.15)
