# Changelog

> **Archived, no longer updated.** This file covers the Python desktop app, v1.1.0 through v2.3.0 (January 2026).
> The web app that replaced it ([PR #1](https://github.com/McDic/pokercraft-local/pull/1), February 2026) started at 3.0.0 and was bumped up to 3.1.2 ([PR #14](https://github.com/McDic/pokercraft-local/pull/14), May 2026), with no GitHub Releases or entries here. Version numbers haven't been bumped since.
> Changes are recorded in the [merged pull requests](https://github.com/McDic/pokercraft-local/pulls?q=is%3Apr+is%3Amerged), and the web app's header shows the commit it was built from.
>
> The file stays because the notes of every GitHub Release (v1.1.3 through v2.3.0) link here.

## v2.3.0

- Added table in Historical Performance section
- Moved a legend to bottom in several graphs in Tourney Summary Analysis

## v2.2.2

- Fixed wrong hand categorization(pocket) on internal calculation in Hand Usage by Position part

## v2.2.1

- Better GUI design: Now the entire window size is slightly bigger
- Bug fix on VPIP calculation, and also added range usage percentage

## v2.2.0

- Introduced "Your Hand Usage by Positions" section in hand history analysis
- Reworked a lot in GUI; Now there are separated sections for each settings or exportings
- Some optimizations on rust side module calculations
- Added Korean documentation for non-programmer Koreans

## v2.1.0

- Introduced "Chip Histories" section in hand history analysis
  - Chip stack over time chart
  - Inversed cumulative histogram of number of hands played chart
  - Death Threshold histogram chart
- Some internal helper data structures were developed(`SequentialHandHistories`, `GeneralSimpleSegTree`)

## v2.0.6

- Fixed that `HandHistory.calculate_equity_arbitrary` always accessed cache on HU, which shouldn't

## v2.0.5

- No visible changes to user; GUI & CI bugfixes

## v2.0.0

- Introduced hand history analysis
  - Featured charts: All-in equity charts
- Better logging is implemented(No more using `print`)
- Tweaked GUI for new features
  - Now "Enter" key is no more working on GUI
- Introduced local rust module
  - Merged `pokercraft-local-bankroll` rust module to local using `maturin`
- Now translations(except plot documentations) are managed by [`.json` file](./pokercraft_local/translation_values.json)

## v1.8.1

- Introduced "Max Drawdown" on "Historical Performance" section
- Fixed zero division error on tournament with zero prize pool
- Added head summaries on HTML report

## v1.8.0

- Added "Current Net Profit" horizontal line in "Historical Performance" section
- Updated "Relative Prize Returns with Re-entries" section (RRE Heatmaps)
  - Added RRE by time of day
  - Adjusted column widths
- Added "Prizes by Weekday" sunburst chart in "Your Prizes" section

## v1.7.2

- Now GUI makes a warning pop-up at the beginning if the current program version is outdated

## v1.7.1

- Now unzipping is not necessary anymore; You can directly analyze `.zip` files
- Added new RR-RankPercentile chart
    - Use linear regression from `statsmodels`
- Use more strict criteria on bankroll analysis simulations; Use `RRs` instead of `RRE` (Read in-html docs for details)
- Use correct weights for bold fonts
- Improved minor translations
- Add subtitles for each plot
- Added option to fetch realtime currency conversion rate from the Forex
- Removed maximum data points for resampling
- Added range-slider on the "Historical Performance" section

## v1.6.1

- Now supports multiple languages; English, Korean
- Added in-html documentations for each plot
- Minorly changed some legend names in some plots
- Fixed encoding bug from v1.6.0 for Windows; Use utf-8

## v1.5.0

- Correctly calculate RR by considering number of re-entries
- Changed color scale of heatmaps
- Added marginal distribution on RR section
- Make grouped legend clickable individually
- Changed y-anchor of label of horizontal lines in heatmap
- Removed ITM scatters

## v1.4.1

- Added new Prize Pie chart
- Added `<hr>` tags to distuingish charts easier on HTML
- Restricted y range on historical profitable ratio graph

## v1.3.2

- Do not exit on profit during Monte-carlo simulation on bankroll

## v1.3.1

- Added bankroll analysis chart with development of [pokercraft-local-bankroll](https://github.com/McDic/pokercraft-local-bankroll)
- Fixed parsing for Flip & Go style tournament summaries

## v1.2.0

- Added option to include/exclude freerolls
- Fixed horizontal lines on plots

## v1.1.3

- Include version in generated `.html` file

## v1.1.1

- Fixed minor bug on logarithmic calculations

## v1.1.0

- Added horizontal lines on plots
- Use density heatmaps instead of scatters on RR plots
