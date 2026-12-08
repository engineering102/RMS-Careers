"""Builds ops/library-videos/videos.json from the YouTube upload records and the video kits.

usage: py -3.13 -I gen_library_videos.py <repo-root-with-courseware> <out.json>
"""
import json, re, subprocess, sys
from pathlib import Path

root = Path(sys.argv[1])
out = Path(sys.argv[2])
lc_root = root / 'courseware' / 'leetcode-patterns'
lesson_root = root / 'courseware' / 'dsa-lesson-videos' / 'final'

uploaded = json.loads((lc_root / 'final' / '.uploaded.json').read_text(encoding='utf-8'))
# Uploaded by hand in YouTube Studio (not in .uploaded.json); ids read from the channel on 2026-12-08.
uploaded.update({
    '344': 'ECULuqh-AgI', '58': 'LcnXXCDNMoA', '918': 'qadtDVpV0ps', '219': 'IyM1fvyfQiY',
    '53': 'pVQTxbD0m-s', '189': 'FOOWcmiaUDc', '268': 'fcFaQ8X75Uo', '121': '_0p3OfXyJXM',
    '283': 'QYcnw83_acY', '26': 'sQ97fqCK8r8', '27': '2ODSNoItYrk', '202': '-IFhgiJ82YE',
    '169': 'ehel0tWotKA', '383': 'y9TQ5sfk6VY', '242': 'oHkjNCbtKEM', '217': 'TZIsCfre1iE',
})

path_rows = json.loads((lc_root / 'data' / 'pattern-path.json').read_text(encoding='utf-8'))
difficulty_by_slug = {r['slug']: r.get('difficulty') for r in path_rows}
week_name = {}
for r in path_rows:
    week_name.setdefault(r['week'], r['pattern'].split('·')[-1].strip())
DIFF = {'easy': 'beginner', 'medium': 'intermediate', 'hard': 'advanced'}


def seconds(mp4: Path) -> int:
    res = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(mp4)],
                         capture_output=True, text=True, check=True)
    return round(float(res.stdout.strip()))


def first_paragraph(path: Path) -> str:
    text = path.read_text(encoding='utf-8').strip()
    return text.split('\n\n')[0].strip()


def sentence_case(name: str) -> str:
    return name[:1].upper() + name[1:]


items = []
seen = set()
for kit in sorted((lc_root / 'final').glob('week-*/*/')):
    m = re.match(r'(\d+)-lc(\d+)-(.+)', kit.name)
    week = int(re.match(r'week-(\d+)', kit.parent.name).group(1))
    if not m:
        continue
    order, lc, slug = int(m.group(1)), m.group(2), m.group(3)
    yt = uploaded.get(lc)
    if not yt:
        print(f'skip lc{lc}: not on YouTube', file=sys.stderr)
        continue
    seen.add(lc)
    parts = [p.strip() for p in (kit / 'title.txt').read_text(encoding='utf-8').strip().split('|')]
    problem, technique = parts[0], re.sub(r'\s+in Python$', '', parts[2]) if len(parts) > 2 else ''
    secs = seconds(kit / 'video.mp4')
    items.append({
        'slug': f'video-lc{lc}-{slug}',
        'title': f'{problem} (LeetCode {lc})',
        'description': first_paragraph(kit / 'description.txt'),
        'subject': 'dsa',
        'topic': sentence_case(week_name[week]),
        'sequence': week * 100 + order,
        'videoId': yt,
        'durationSeconds': secs,
        'difficulty': DIFF.get(difficulty_by_slug.get(slug) or '', None),
    })

missing = sorted(set(uploaded) - seen, key=int)
if missing:
    print('uploaded but no kit:', missing, file=sys.stderr)

LESSONS = [
    ('py00-first-program', '4V9gW8Svsfo', 'programming-fundamentals', 'Python', 1),
    ('py01-control-flow', '1W56lnD6oSQ', 'programming-fundamentals', 'Python', 2),
    ('py02-functions', 'EhydQYdOLSU', 'programming-fundamentals', 'Python', 3),
    ('py03-strings', 'SXdQTLZpCAY', 'programming-fundamentals', 'Python', 4),
    ('py04-lists-debugger', 'Ile7gmlz4sY', 'programming-fundamentals', 'Python', 5),
    ('py05-dicts-sets', '2C0wCRpCpPQ', 'programming-fundamentals', 'Python', 6),
    ('py06-files-exceptions', 'EdcAkWa_ojs', 'programming-fundamentals', 'Python', 7),
    ('w01-git-from-zero', 'mVot-XpFJqs', 'dev-tools', 'Git and GitHub', 1),
    ('linux01-command-line', '2ImwHd2M5B8', 'dev-tools', 'Linux and the command line', 2),
    ('dsa01-arrays', '5oAgz4287ZQ', 'dsa', sentence_case(week_name[4]), 400),
]
for kit_name, yt, subject, topic, seq in LESSONS:
    kit = lesson_root / kit_name
    title = (kit / 'title.txt').read_text(encoding='utf-8').strip()
    title = re.sub(r"\s*\|\s*Week \d+$", "", title)
    items.append({
        'slug': f'video-{kit_name}',
        'title': title,
        'description': first_paragraph(kit / 'description.txt'),
        'subject': subject,
        'topic': topic,
        'sequence': seq,
        'videoId': yt,
        'durationSeconds': seconds(kit / 'video.mp4'),
        'difficulty': 'beginner',
    })

items.sort(key=lambda i: (i['subject'], i['sequence']))
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps({'pack': 'youtube-videos-2026-12', 'items': items}, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
print(f'{len(items)} videos written to {out}')
