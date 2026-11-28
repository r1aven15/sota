#!/usr/bin/env python3
"""Переименование продукта во всех файлах проекта.

Русские окончания не дают делать простую замену: «сот» встречается внутри
«сотрудник» и «сотня», поэтому границы слова проверяются явно.

    python3 tools/rename.py --to Нуклон --dry-run
    python3 tools/rename.py --to Нуклон
"""
import argparse
import pathlib
import re
import sys

# начальная форма -> грамматический слот; регистр генерируется автоматически
BASE_FORMS = {
    'сота': 'nom_sg',
    'соты': 'nom_pl',
    'соте': 'dat_sg',
    'соту': 'acc_sg',
    'сотой': 'ins_sg',
    'сот': 'gen_pl',
    'сотах': 'prep_pl',
    'сотами': 'ins_pl',
    'сотам': 'dat_pl',
}

OLD_FORMS = {}
for _w, _slot in BASE_FORMS.items():
    OLD_FORMS[_w] = _slot
    OLD_FORMS[_w.capitalize()] = _slot
    OLD_FORMS[_w.upper()] = _slot

SUFFIX = {
    'nom_sg': '',
    'nom_pl': 'ы',
    'dat_sg': 'у',
    'acc_sg': '',
    'ins_sg': 'ом',
    'gen_pl': 'ов',
    'prep_pl': 'ах',
    'ins_pl': 'ами',
    'dat_pl': 'ам',
}

SKIP_DIRS = {'.git', 'node_modules', 'tools'}
SUFFIXES = {'.html', '.md', '.json', '.yml', '.txt'}


def styled(base: str, old: str) -> str:
    if old.isupper():
        return base.upper()
    if old[:1].isupper():
        return base.capitalize()
    return base


def pattern(word: str) -> re.Pattern:
    return re.compile(r'(?<![А-Яа-яЁё])' + re.escape(word) + r'(?![А-Яа-яЁё])')


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--to', required=True, help='новое название в именительном падеже')
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--root', default='.')
    args = ap.parse_args()

    base = args.to
    pairs = [(old, styled(base + SUFFIX[slot], old)) for old, slot in OLD_FORMS.items()]
    pairs.sort(key=lambda p: len(p[0]), reverse=True)

    root = pathlib.Path(args.root).resolve()
    total = 0
    for path in sorted(root.rglob('*')):
        if not path.is_file() or path.suffix not in SUFFIXES:
            continue
        if SKIP_DIRS & set(path.relative_to(root).parts):
            continue
        text = path.read_text(encoding='utf-8')
        hits = 0
        for old, new in pairs:
            text, n = pattern(old).subn(new, text)
            hits += n
        if hits:
            total += hits
            print(f'{path.relative_to(root)}: {hits}')
            if not args.dry_run:
                path.write_text(text, encoding='utf-8')
    print(('найдено замен: ' if args.dry_run else 'заменено: ') + str(total))
    return 0


if __name__ == '__main__':
    sys.exit(main())
