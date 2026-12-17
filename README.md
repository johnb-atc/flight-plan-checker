# Ground — UK flight plan checker

Static GitHub Pages app for VATSIM simulation only. Serve over HTTPS or localhost. When opening index.html directly, select navigation.bin once per build. The encrypted bytes are cached locally when browser storage is available. A changed build or invalid cache triggers a fresh prompt.

Publish navigation.bin and bundle.js together with the site scripts. The key ships with the client. AES-256-GCM detects a damaged or mismatched bundle but does not restrict copying. Previous Git versions may still contain plain data. Check redistribution rights before publishing.

## Rebuild

From the project root use Python with openpyxl and lxml, plus Node.js. The private import tools stage the NATS AIP/SRD and map as AIRAC/input/data.js and AIRAC/input/map.js. Supply the corresponding Rolling RAD workbook at AIRAC/rad-local/source.xlsx and French SIA ENR 3.2 and 4.4 HTML files at AIRAC/fr3.2.html and AIRAC/fr4.4.html. Run python build_bundle.py. Rebuild for RAD revisions even within a cycle.

Only selected UK RAD references are displayed. Verify conditions, exceptions, activation, restrictions and effective dates manually. A missing reference does not establish availability.

French sequence and fix data adapted from DGAC/SIA France ENR 3.2 and 4.4, effective 26 November 2026, under [Licence Ouverte](https://www.sia.aviation-civile.gouv.fr/pub/media/news/file/l/i/licenceopendata-vf_2.pdf). Only the continuation to the next filed fix is plotted. Direction and levels outside the UK are unchecked.

## Additional border coverage

Supply matching [AirNav Ireland ENR 3.3](https://www.airnav.ie/AIRAC/2026-11-26-AIRAC/html/eAIP/EI-ENR-3.3-en-IE.html) and [ENR 4.4](https://www.airnav.ie/AIRAC/2026-11-26-AIRAC/html/eAIP/EI-ENR-4.4-en-IE.html) as AIRAC/ei3.3.html and AIRAC/ei4.4.html. Download the [VATSIM UK sector release](https://github.com/VATSIM-UK/UK-Sector-File/releases/tag/2026%2F12) source ZIP as AIRAC/uk2612.zip. Publish sector-source.zip alongside the app. It contains the GPL-3.0 sector coordinate sources and licence. The build converts DMS to decimal degrees. The other datasets are separate.

Selected Belgian and Dutch endpoint references come from the [Belgian ENR](https://ops.skeyes.be/html/belgocontrol_static/eaip/eAIP_Product/ENR.pdf) and EUROCONTROL MUAC briefs for [January](https://www.eurocontrol.int/sites/default/files/2026-01/eurocontrol-muac-ao-airac-2601-brief.pdf), [February](https://www.eurocontrol.int/sites/default/files/2026-01/eurocontrol-muac-ao-airac-2602-brief.pdf) and [summer](https://www.eurocontrol.int/sites/default/files/2026-03/eurocontrol-muac-ao-airac-summer-2026-brief.pdf) 2026 and [earlier examples](https://www.eurocontrol.int/sites/default/files/2022-11/eurocontrol-muac-ao-airac-2212-brief.pdf). They may skip intermediate points and require current verification. The UK assessment only covers the UK portion.
