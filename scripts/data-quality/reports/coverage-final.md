# Coverage (stat-datawriter)

Live registry ids: 1173 (of 6444); ids with a missing level or race: 1065.

## Against the Census-published denominators (build-coverage-matrix.mjs, 98 ACS table families)

- published cells 6,597,384; served 3,723,891; explicit suppressed rows 333,137; policy small-n (universe < 100) 2,540,356; **open gaps 0**.
- coverage of source-published, policy-eligible cells: 100% ; strict served/published: 56.44% (the remainder is the small-n suppression rule).

## Gap classes (live ids with a missing level or race)

- SOURCE_NOT_PUBLISHED: 958
- SINGLE_VINTAGE_LEGACY: 31
- CONCEPT_COVERED: 49
- POLICY_SUPPRESSED: 27

## Ids serving each level

- county: 511
- state: 997
- place: 367
- tract: 185
- zcta: 243
- cbsa: 44
- us: 33
- district: 1
- school: 2

## Ids serving each race group

- aian: 839
- all: 795
- asian: 813
- black: 963
- hispanic: 742
- nhpi: 591
- white: 865
- multiracial: 651
- other: 374
- people_of_color: 35
- unreported: 85

## By domain

| domain | live ids | all levels | all races | both |
|---|---:|---:|---:|---:|
| economics | 108 | 17 | 27 | 15 |
| workforce | 49 | 13 | 21 | 13 |
| education | 117 | 43 | 14 | 13 |
| infrastructure | 26 | 23 | 14 | 14 |
| demographics | 46 | 8 | 13 | 8 |
| housing | 105 | 30 | 31 | 20 |
| social_services | 12 | 8 | 5 | 5 |
| health | 414 | 4 | 135 | 4 |
| health_insurance | 14 | 6 | 6 | 6 |
| criminal_justice | 144 | 6 | 9 | 6 |
| child_family_welfare | 25 | 0 | 0 | 0 |
| civic | 24 | 5 | 4 | 4 |
| environmental_health | 5 | 0 | 0 | 0 |
| social_justice | 84 | 0 | 0 | 0 |
