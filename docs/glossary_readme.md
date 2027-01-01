# UVR glossary - README and manifest

The paper's sentence extraction, frozen into three searchable files.
The concept records carry meanings, aliases and references; the
fragment records carry each sentence's verbatim claim and the
paragraph coordinate it was found at. Searching is flat-file only:
grep, rg, awk or any line tool. There is nothing to build to query
it; `scripts/glossary.py` adds record rendering and the joins.

## Index

| file | contents | codes |
|------|----------|-------|
| glossary_readme.md | this introduction, the manifest and the index | — |
| glossary_terms.md | one record per concept: term, first appearance, source, meaning, aliases, relations, dependencies, fragment pointers | E, T |
| glossary_fragments.md | one row per sentence: coordinate, concepts, verbatim claim, classification | F |

Codes: `E<NN>` names a concept and never moves to a different sense;
`F<NNNN>` names one sentence at one paragraph coordinate, in dataset
order. A concept's `also:` lines point at fragment codes; a
fragment's `concepts:` column names concept codes.
`T<NN>` names a concept from the design documentation or a decision
ruling; every `T` record's `- source:` names where it was found, and `E`
records take the paper's sentence extraction as their source unless a
record says otherwise.
A retired concept keeps its record in the terms file with
`- status: EXTINCT`, and the fragments file cites it as `name [EXTINCT]`
rather than mapping it to a living code.

## Searching

Flat-file, so plain line tools work:

```sh
# every alias and meaning mentioning a phrase
rg -n 'nomination rider' docs/glossary_terms.md docs/glossary_fragments.md

# one concept record, all fields
rg -n -A 10 '^## E44' docs/glossary_terms.md

# concepts a fragment belongs to, straight out of the row
rg -n '000/S4\b' docs/glossary_fragments.md

# join A to B with awk: a concept's also: codes resolved to rows
awk -F'|' 'FNR>2 && /^\| F[0-9]/{g=$2; gsub(/ /,"",g); f[g]=$0; next} /also: F[0-9]/{s=$0; while(match(s,/F[0-9]+/)){print f[substr(s,RSTART,RLENGTH)]; s=substr(s,RSTART+RLENGTH)}}' 
docs/glossary_fragments.md docs/glossary_terms.md

# the same joins, the readable way:
uv run scripts/glossary.py join E44
uv run scripts/glossary.py join F0017
```

## Manifest

- concepts: 277 records with E codes, of which 4 EXTINCT
- design records: 110 records with T codes, of which 7 EXTINCT
- fragments: 552 records with F codes
- sentence concepts named outside the glossary: 115 distinct literal names, kept verbatim in the fragments rows
- glossary_terms.md sha256: d11553885222f38c03f02912a084739d5dedbcbd7fac34aa5361ddba6732d39f
- glossary_fragments.md sha256: 5b5290bcbd13a442fbb5b12cb73844d26af96afc0913dce018bc9a098dfdb864
- records are appended with `uv run scripts/glossary.py add <import.md> --source <doc>`;
  the file is append-only and is never rebuilt. The raw datasets are
  backed up in the secret methodology and
  glossary gists:
  https://gist.github.com/simbo1905/a00af483ad1f41ac3b2a29ffeae50f73
  https://gist.github.com/simbo1905/85a60d67b312df4bb29e7220acdd93f8
- sources: `.tmp/extracted-concepts.md` (E01–),
  `.tmp/all_sentences_and_concepts.md` (fragments for paragraphs
  000–118).
