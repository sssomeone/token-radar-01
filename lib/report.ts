// A plain-language summary of the finished board, as Markdown.
//
// The dashboard is the thing a reader clicks through; this report is the thing
// a reader can paste into a note, an email or a thread. It says, in words and
// small tables, what the board found: which pre-token protocols the model
// values most, how far the watchlist is covered, which protocols moved fastest
// in the last seven days, and how the ranked value is spread across
// categories. It never scores anything itself. Every number it prints comes
// from the board and the radar data main.ts already built, so the report can
// never disagree with the dashboard: if the board changes, the report follows.
//
// The report is written to out/report.md, next to board.json, before the
// dossier is built, so the dossier covers it like every other output file.

import type { BoardRow, RadarData } from './model.ts';

/** A dollar figure shortened for a table: billions, millions, thousands. */
function usdShort(value: number): string {
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value}`;
}

/** A dollar figure written out in full, with thousands separators. */
function usdFull(value: number): string {
  return `$${Math.round(value).toLocaleString('en-US')}`;
}

/** A percentage with an explicit sign, one decimal place. */
function signedPct(value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${Math.abs(value).toFixed(1)}%`;
}

/** A seven-day change as the report prints it, or a dash when unknown. */
function changeText(value: number | null): string {
  return value === null ? '—' : signedPct(value);
}

/** Make a string safe inside a Markdown table cell. */
function cellText(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

/** A protocol's name as a table cell, with its slug beside it for searching. */
function namedCell(name: string, slug: string): string {
  return `${cellText(name)} (\`${cellText(slug)}\`)`;
}

/** A Markdown heading of the given depth, with a blank line after it. */
function heading(depth: number, text: string): string {
  return `${'#'.repeat(depth)} ${text}\n\n`;
}

/** A Markdown table from a header row and body rows. */
function table(header: string[], body: string[][]): string {
  const head = `| ${header.join(' | ')} |`;
  const rule = `| ${header.map(() => '---').join(' | ')} |`;
  const rows = body.map((cells) => `| ${cells.join(' | ')} |`);
  return [head, rule, ...rows].join('\n');
}

/**
 * The board's headline figures, as one short paragraph and a small table.
 * The paragraph is meant to be read aloud: it names the size of the board,
 * how many of its rows were already on the watchlist, how many the radar
 * found below the floor, and what the whole ranked set is worth together.
 */
function glanceSection(board: BoardRow[], radar: RadarData): string {
  const watchlistRows = board.filter((row) => radar.rows.find((r) => r.slug === row.slug)?.watchlist).length;
  const earlyRows = board.length - watchlistRows;
  const totalValue = board.reduce((sum, row) => sum + row.implied_value_usd, 0);
  const top = board[0];
  const lines: string[] = [];
  lines.push(heading(2, 'At a glance'));
  lines.push(
    `The board ranks **${board.length}** pre-token protocols. ` +
      `**${watchlistRows}** of them were already on the watchlist, and **${earlyRows}** ` +
      `are early rows the radar found below the $${radar.floor_usd.toLocaleString('en-US')} floor. ` +
      `Together the ranked protocols carry **${usdShort(totalValue)}** of implied value. ` +
      `The strongest row is **${top ? cellText(top.name) : 'none'}** at **${top ? usdShort(top.implied_value_usd) : '—'}**.`,
  );
  lines.push('');
  lines.push(
    table(['Figure', 'Value'], [
      ['Snapshot date', radar.as_of],
      ['Snapshot source', cellText(radar.source)],
      ['Watchlist size', `${radar.watchlist_size}`],
      ['Board rows', `${board.length}`],
      ['Early rows below the floor', `${earlyRows}`],
      ['Live-token protocols set aside', `${radar.live_size}`],
      ['Total implied value', usdFull(totalValue)],
      ['Top implied value', top ? usdFull(top.implied_value_usd) : '—'],
    ]),
  );
  lines.push('');
  return lines.join('\n');
}

/**
 * The ten strongest rows, as a table. TVL is the size of the record a token
 * would price; the seven-day change is the most recent movement; implied
 * value is the model's answer. Ranks are the board's own ranks, so the table
 * reads in the same order as the dashboard's first page.
 */
function topTenSection(board: BoardRow[]): string {
  const lines: string[] = [];
  lines.push(heading(2, 'Top 10 by implied value'));
  const top = board.slice(0, 10);
  lines.push(
    table(
      ['Rank', 'Protocol', 'TVL', '7-day change', 'Implied value'],
      top.map((row) => [
        `${row.rank}`,
        namedCell(row.name, row.slug),
        usdShort(row.tvl_usd),
        changeText(row.change_7d),
        `**${usdShort(row.implied_value_usd)}**`,
      ]),
    ),
  );
  lines.push('');
  if (top.length > 0) {
    const first = top[0]!;
    const tenth = top[top.length - 1]!;
    lines.push(
      `The top row is worth about **${(first.implied_value_usd / tenth.implied_value_usd).toFixed(1)}×** ` +
        `the tenth row, so the board's head is concentrated: a small number of protocols ` +
        `carry most of the value the model sees.`,
    );
    lines.push('');
  }
  return lines.join('\n');
}

/** One mover row: rank, name, and the week's change, for the movers tables. */
function moverRow(rank: number, row: BoardRow): string[] {
  return [`${rank}`, namedCell(row.name, row.slug), changeText(row.change_7d), usdShort(row.implied_value_usd)];
}

/**
 * The week's fastest movers in both directions. A protocol only counts here
 * when the snapshot records a seven-day change for it; rows with no change
 * figure are left out rather than guessed at. A large rise is not by itself
 * a recommendation: the model clamps weekly growth before it prices a row,
 * so a spike cannot carry a protocol to the top on its own.
 */
function moversSection(board: BoardRow[]): string {
  const withChange = board.filter((row) => row.change_7d !== null);
  const gainers = [...withChange].sort((a, b) => (b.change_7d ?? 0) - (a.change_7d ?? 0)).slice(0, 5);
  const decliners = [...withChange].sort((a, b) => (a.change_7d ?? 0) - (b.change_7d ?? 0)).slice(0, 5);
  const lines: string[] = [];
  lines.push(heading(2, 'Biggest movers, last 7 days'));
  lines.push(`**${withChange.length}** of the ${board.length} ranked rows record a seven-day change.`);
  lines.push('');
  lines.push(heading(3, 'Fastest risers'));
  lines.push(
    table(
      ['Board rank', 'Protocol', '7-day change', 'Implied value'],
      gainers.map((row) => moverRow(row.rank, row)),
    ),
  );
  lines.push('');
  lines.push(heading(3, 'Fastest fallers'));
  lines.push(
    table(
      ['Board rank', 'Protocol', '7-day change', 'Implied value'],
      decliners.map((row) => moverRow(row.rank, row)),
    ),
  );
  lines.push('');
  lines.push(
    `A riser and a faller can sit side by side on the board: the ranking is by ` +
      `implied value, not by the week's direction, and a protocol that fell hard ` +
      `can still rank above one that rose, when its TVL and its history are larger.`,
  );
  lines.push('');
  return lines.join('\n');
}

/** One category's tally: how many ranked rows it holds and what they are worth. */
interface CategoryTally {
  label: string;
  count: number;
  total: number;
  best: string;
  bestValue: number;
}

/**
 * The board broken down by category. Categories with no name in the snapshot
 * are grouped under one label rather than dropped, so the counts always add
 * up to the board's size. The table is ordered by total implied value, so
 * the categories that dominate the board come first.
 */
function categorySection(board: BoardRow[]): string {
  const tallies = new Map<string, CategoryTally>();
  for (const row of board) {
    const label = row.category === null || row.category.trim() === '' ? 'Uncategorised' : row.category;
    const tally = tallies.get(label) ?? { label, count: 0, total: 0, best: row.name, bestValue: row.implied_value_usd };
    tally.count += 1;
    tally.total += row.implied_value_usd;
    if (row.implied_value_usd > tally.bestValue) {
      tally.best = row.name;
      tally.bestValue = row.implied_value_usd;
    }
    tallies.set(label, tally);
  }
  const ordered = [...tallies.values()].sort((a, b) => b.total - a.total || b.count - a.count);
  const grand = board.reduce((sum, row) => sum + row.implied_value_usd, 0);
  const lines: string[] = [];
  lines.push(heading(2, 'Value by category'));
  lines.push(
    table(
      ['Category', 'Rows', 'Share of rows', 'Total implied value', 'Share of value', 'Strongest protocol'],
      ordered.map((tally) => [
        cellText(tally.label),
        `${tally.count}`,
        `${((tally.count / board.length) * 100).toFixed(1)}%`,
        usdShort(tally.total),
        `${((tally.total / grand) * 100).toFixed(1)}%`,
        cellText(tally.best),
      ]),
    ),
  );
  lines.push('');
  if (ordered.length > 0) {
    const head = ordered[0]!;
    lines.push(
      `**${cellText(head.label)}** holds the largest share of the board's value at ` +
        `**${usdShort(head.total)}** across ${head.count} row${head.count === 1 ? '' : 's'}, ` +
        `led by ${cellText(head.best)}.`,
    );
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * How completely the watchlist is covered. The gate requires every watchlist
 * slug to be ranked, so this section names the count and, when any slug is
 * missing, names the missing ones. It also lists the five strongest
 * watchlist rows, so a reader can see at a glance what the floor itself
 * contributes to the board.
 */
function watchlistSection(board: BoardRow[], radar: RadarData): string {
  const watchlistRows = board.filter((row) => radar.rows.find((r) => r.slug === row.slug)?.watchlist);
  const lines: string[] = [];
  lines.push(heading(2, 'Watchlist coverage'));
  lines.push(
    `**${watchlistRows.length} of ${radar.watchlist_size}** watchlist protocols are ranked. ` +
      (watchlistRows.length === radar.watchlist_size
        ? 'Coverage is complete: every slug on the watchlist appears on the board.'
        : 'Coverage is incomplete: some watchlist slugs are missing from the board.'),
  );
  lines.push('');
  const strongest = [...watchlistRows].sort((a, b) => a.rank - b.rank).slice(0, 5);
  if (strongest.length > 0) {
    lines.push(heading(3, 'Strongest watchlist rows'));
    lines.push(
      table(
        ['Rank', 'Protocol', 'TVL', 'Implied value'],
        strongest.map((row) => [`${row.rank}`, namedCell(row.name, row.slug), usdShort(row.tvl_usd), usdShort(row.implied_value_usd)]),
      ),
    );
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * The model, in one paragraph, for a reader who has not seen the code. The
 * multiple is the market's own price for a dollar of locked value, taken as
 * the middle value across the snapshot's live-token protocols; a protocol's
 * locked value is multiplied by it, then adjusted for how its locked value
 * moved in the last week and for how long it has run without a token. The
 * weekly move is capped on both sides so a single wild week cannot decide a
 * row, and the age adjustment starts below one for young protocols and rises
 * to one for protocols that have run three years or more.
 */
function methodSection(radar: RadarData): string {
  const model = radar.model;
  const basis = radar.multiple_basis;
  const lines: string[] = [];
  lines.push(heading(2, 'How the value is worked out'));
  lines.push(
    `Each protocol's implied value starts from its total value locked, priced at ` +
      `**${model.base_multiple}** — the median market-cap-to-TVL ratio across the ` +
      `**${basis.live_count}** live-token protocols in this snapshot, so the price comes ` +
      `from the market itself rather than from an assumed number. That base is then ` +
      `adjusted twice: once for the protocol's seven-day TVL change, clamped between ` +
      `**${model.growth_floor}%** and **+${model.growth_cap}%** and weighted at ` +
      `**${model.growth_weight}**, and once for its age, which lifts the value from ` +
      `**${model.maturity_floor}** for a newly listed protocol up to **1.0** for one listed ` +
      `**${model.maturity_days}** days or more (a protocol with no listing date is treated ` +
      `as **${model.unknown_age_days}** days old). No protocol is ever given special ` +
      `treatment by name: the same arithmetic scores every row on the board.`,
  );
  lines.push('');
  return lines.join('\n');
}

/**
 * The whole report, in order: a title, the headline figures, the top ten,
 * the week's movers, the category split, the watchlist coverage, and the
 * method. The sections are separated by horizontal rules so the document
 * reads well both rendered and as plain text.
 */
export function buildReport(board: BoardRow[], radar: RadarData): string {
  const parts: string[] = [];
  parts.push(`# Token Radar — board report\n`);
  parts.push(`Snapshot ${radar.as_of} · ${cellText(radar.source)} · model ${cellText(radar.model_version)}\n`);
  parts.push(glanceSection(board, radar));
  parts.push('---\n');
  parts.push(topTenSection(board));
  parts.push('---\n');
  parts.push(moversSection(board));
  parts.push('---\n');
  parts.push(categorySection(board));
  parts.push('---\n');
  parts.push(watchlistSection(board, radar));
  parts.push('---\n');
  parts.push(methodSection(radar));
  parts.push(`_Generated by the token radar from the sealed snapshot; every figure here is taken from board.json._\n`);
  return parts.join('\n');
}
