# Card adaptor candidates

Config `candidate_from_card` fields are baseline copies resolved from `cardPath` at run time; they cannot drift independently from `data/cards`. Other candidate fields are intentional proposals, including fields which differed from the catalog when this migration was made, and remain subject to existing QA and review. A missing baseline field or a field specified both as a proposal and a baseline is an error. New baseline fields should use `candidate_from_card`; do not convert a differing proposal without reviewing its effect on output.
