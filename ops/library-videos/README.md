# Library video pack

`videos.json` lists the YouTube videos that go into the student Library as lectures: 97 Pattern Path LeetCode
solutions (subject DSA, one section per Pattern Path week) and 10 lesson videos (Python, Git, Linux, Arrays).

Each entry sets the Library shelf (`subject`), the section inside Lectures (`topic`) and `sequence`, which keeps a
series in order (Pattern Path week × 100 + problem number in the week).

## Import

```
pnpm --filter @rms/admin videos:import --target=test [--dry-run]
pnpm --filter @rms/admin videos:import --target=production --confirm-production=<endpoint> [--dry-run]
```

Items are created as global, published lectures with `inLibrary: true` and tagged `metadata.videoPack`, so a re-run
updates them in place. A video already linked from other content is skipped with a warning.

## Regenerate

`build-videos-json.py` rebuilds the file from the video kits in `courseware/` (not in git) and the channel's upload
records. Add new uploads there (or edit `videos.json` by hand), then run the import again.

```
py -3.13 -I ops/library-videos/build-videos-json.py . ops/library-videos/videos.json
```
