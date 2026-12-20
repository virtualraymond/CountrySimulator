"""Inventory performance review sites. A match is not proof of runtime cost."""
import argparse
import csv
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / 'Assets'
PATTERNS = {
    'recipe wrapper': r'\bnew\s+Recipes\s*\(',
    'method grouping': r'\bnew\s+ProductionMethods\s*\(',
    'reflection': r'\b(?:JArray|JObject|JToken)\.FromObject\s*\(',
    'json field': r'\[\s*"[^"\n]+"\s*\]',
    'json construction': r'\bnew\s+J(?:Object|Array|Value)\b',
    'clone': r'\.DeepClone\s*\(',
    'packet conversion': r'\bConvert\.(?:From|To)Base64String\s*\(',
    'binary stream': r'\bnew\s+(?:MemoryStream|BinaryReader|BinaryWriter)\s*\(',
    'indexed access review': r'\.(?:GetValue|SetValue)\s*\(',
    'sequence traversal': r'\.(?:Where|Select|SelectMany|Sum|FirstOrDefault|ToLookup|GroupBy|Distinct|OrderBy(?:Descending)?)\s*\(',
    'lookup review': r'\.(?:IndexOf|Contains|Remove)\s*\(',
    'numeric buffer': r'\bnew\s+(?:int|double|float|long|byte|sbyte|bool)\s*\[',
    'collection': r'\bnew\s+(?:Dictionary|List|HashSet)<[^;\n]+?>\s*\(\s*\)',
    'table access': r'\bNativeData\.Tables\s*\(',
}


def inventory():
    patterns = [(key,re.compile(value)) for key,value in PATTERNS.items()]
    for path in sorted(ROOT.rglob('*.cs')):
        filename = path.relative_to(ROOT).as_posix()
        if filename.startswith('Simulation/Native/Native'):
            section = 'native'
        elif filename.startswith('Simulation/'):
            section = 'other simulation'
        else:
            section = 'player and tools'
        for i,line in enumerate(path.read_text(encoding='utf-8-sig').splitlines(),1):
            if line.lstrip().startswith('//'):
                continue
            for key,pattern in patterns:
                for match in pattern.finditer(line):
                    yield section,filename,i,match.start()+1,key


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output',type=Path)
    args = parser.parse_args()
    totals = Counter()
    with args.output.open('w',newline='',encoding='utf-8') as file:
        writer = csv.writer(file)
        writer.writerow(['section','file','line','column','review'])
        for row in inventory():
            totals[row[0],row[-1]] += 1
            writer.writerow(row)
    print('review | native | other simulation | player and tools')
    for key in PATTERNS:
        print(key, *(totals[area,key] for area in ('native','other simulation','player and tools')))
