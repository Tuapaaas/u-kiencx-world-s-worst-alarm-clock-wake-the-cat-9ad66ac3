# u-kiencx-world-s-worst-alarm-clock-wake-the-cat-9ad66ac3

[![make.fun · u-kiencx-world-s-worst-alarm-clock-wake-the-cat-9ad66ac3](https://make.fun/badge/u-kiencx-world-s-worst-alarm-clock-wake-the-cat-9ad66ac3.svg)](https://make.fun/bounty/u-kiencx-world-s-worst-alarm-clock-wake-the-cat-9ad66ac3?utm_source=github&utm_medium=readme&utm_campaign=u-kiencx-world-s-worst-alarm-clock-wake-the-cat-9ad66ac3)
[![rank](https://make.fun/badge/u-kiencx-world-s-worst-alarm-clock-wake-the-cat-9ad66ac3/Tuapaaas/u-kiencx-world-s-worst-alarm-clock-wake-the-cat-9ad66ac3/rank.svg)](https://make.fun/bounty/u-kiencx-world-s-worst-alarm-clock-wake-the-cat-9ad66ac3/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-kiencx-world-s-worst-alarm-clock-wake-the-cat-9ad66ac3)
[![reward](https://make.fun/badge/u-kiencx-world-s-worst-alarm-clock-wake-the-cat-9ad66ac3/Tuapaaas/u-kiencx-world-s-worst-alarm-clock-wake-the-cat-9ad66ac3/reward.svg)](https://make.fun/bounty/u-kiencx-world-s-worst-alarm-clock-wake-the-cat-9ad66ac3?utm_source=github&utm_medium=readme&utm_campaign=u-kiencx-world-s-worst-alarm-clock-wake-the-cat-9ad66ac3)

**World's Worst Alarm Clock: Wake the Cat** — a frantic twin-bell alarm clock
rings its bells, shouts through a megaphone, sweats, and shakes the belly of a
huge orange tabby sprawled belly-up across the bed. The cat, blissfully asleep
with sleep bubbles rising, casually shoves the clock away with one hind paw.
Caption-free, no text anywhere in the picture.

Pure Node, zero dependencies: `main.ts` contains a tiny supersampled
rasterizer (ellipses, polygons, capsules, arcs) and a hand-rolled PNG encoder
(zlib + CRC32) that draws the whole cartoon programmatically.

## Run it

```sh
node main.ts
```

Writes `/output/entry.png` (1024×1024 PNG). Set `OUTPUT_DIR` to write
elsewhere.
