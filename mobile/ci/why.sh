#!/bin/bash
# puts the reason a step failed on the run's page: bash ci/why.sh <log>
T=$(grep -nE "error:|error |FAIL|What went wrong|Could not|Exception|\* Try|FAILED" -A3 "$1" | head -40 | cut -c1-300)
[ -z "$T" ] && T=$(tail -25 "$1" | cut -c1-300)
T="${T//'%'/%25}"; T="${T//$'\r'/}"; echo "::error title=why::${T//$'\n'/%0A}"
