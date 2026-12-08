#!/usr/bin/env python3
"""Кладёт фото лица в очередь Form III (form3_photo_queue, мигр. 876) — и больше ничего.

Страница Form III под входом суперпользователя сама переносит фото в карточку.
Запуск:
    python3 -I scripts/form3_photo_queue.py dry  <vaishnava_id>=<путь.jpg> ...   # пробный прогон (ничего не пишет)
    python3 -I scripts/form3_photo_queue.py real <vaishnava_id>=<путь.jpg> ...   # запись
Токен — SUPABASE_ACCESS_TOKEN из .env.local (не печатается).
"""
import base64
import json
import os
import re
import sys
import urllib.request

PROJECT = 'mymrijdfqeevoaocbzfy'
ENV = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '.env.local')
UUID = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
MAX_BYTES = 400_000


def main():
    if len(sys.argv) < 3 or sys.argv[1] not in ('dry', 'real'):
        sys.exit(__doc__)
    mode = sys.argv[1]
    vals = []
    for arg in sys.argv[2:]:
        vid, _, path = arg.partition('=')
        if not UUID.match(vid):
            sys.exit(f'не uuid: {vid}')
        data = open(path, 'rb').read()
        if data[:3] != b'\xff\xd8\xff':
            sys.exit(f'не JPEG: {path}')
        if len(data) > MAX_BYTES:
            sys.exit(f'больше {MAX_BYTES} байт, уменьшите (sips -Z 600): {path}')
        vals.append(f"('{vid}', '{base64.b64encode(data).decode()}')")
    who = (" (select coalesce(spiritual_name, first_name || ' ' || last_name) from public.vaishnavas v"
           ' where v.id = x.vaishnava_id::uuid) as who,'
           ' (select photo_url is not null from public.vaishnavas v where v.id = x.vaishnava_id::uuid) as has_photo')
    if mode == 'dry':   # ничего не пишет: кто это, есть ли уже фото, размер
        sql = ('select x.vaishnava_id, length(x.image_base64) as len,' + who +
               ' from (values ' + ', '.join(vals) + ') x(vaishnava_id, image_base64);')
    else:
        sql = ('insert into public.form3_photo_queue (vaishnava_id, image_base64) values ' +
               ', '.join(v.replace("', '", "'::uuid, '", 1) for v in vals) +
               ' returning vaishnava_id, length(image_base64) as len;')
    token = next(l.split('=', 1)[1].strip() for l in open(ENV) if l.startswith('SUPABASE_ACCESS_TOKEN='))
    req = urllib.request.Request(
        f'https://api.supabase.com/v1/projects/{PROJECT}/database/query',
        data=json.dumps({'query': sql}).encode(),
        headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json', 'User-Agent': 'srsk-form3'})
    print(mode, urllib.request.urlopen(req).read().decode())


if __name__ == '__main__':
    main()
