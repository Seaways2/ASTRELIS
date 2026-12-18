# ASTRELIS films

Each film runs for 30 seconds with English captions and stereo sound. Open a player below and choose **Download MP4** to save the complete 1080p video.

| Film | Landscape | Portrait |
| --- | --- | --- |
| Black Gold | [16:9](https://seaways2.github.io/ASTRELIS/?film=black-gold-landscape#films) | [9:16](https://seaways2.github.io/ASTRELIS/?film=black-gold-portrait#films) |
| Paw Café | [16:9](https://seaways2.github.io/ASTRELIS/?film=paw-cafe-landscape#films) | [9:16](https://seaways2.github.io/ASTRELIS/?film=paw-cafe-portrait#films) |

## Local playback

Each folder holds one MP4 split into 32 consecutive byte ranges, from `00.part` through `31.part`. The player loads only the selected film and joins its parts in order. To export all four videos from a local checkout, run this command from the repository root in PowerShell with Node.js installed. It creates new files in the current directory and skips existing ones.

```powershell
node -e "
const fs = require('node:fs')
for (const dir of fs.readdirSync('docs/films', { withFileTypes: true })) {
  const out = dir.name + '.mp4'
  if (!dir.isDirectory() || fs.existsSync(out)) continue
  const parts = Array.from({ length: 32 }, (_, i) =>
    fs.readFileSync('docs/films/' + dir.name + '/' + String(i).padStart(2, '0') + '.part')
  )
  fs.writeFileSync(out, Buffer.concat(parts), { flag: 'wx' })
}
"
```
