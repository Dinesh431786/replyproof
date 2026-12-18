import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box, DonutChart, DynamicTable, Heading, HorizontalBarChart, Inline, Link, Lozenge, SectionMessage, Select, Spinner, Stack, Strong, Text, useProductContext,
} from '@forge/react';
import { invoke, realtime } from '@forge/bridge';
import { notCheckedText, outcomeOf } from '../core/outcomes.js';

// A burst of grades (a backfill, a busy hour) becomes one reload every few seconds, not one per ticket.
const RELOAD_AFTER_MS = 4000;

const Stat = ({ label, value, color = 'color.background.neutral' }) => (
  <Box padding="space.200" backgroundColor={color} xcss={{ width: '20%' }}>
    <Stack space="space.050">
      <Heading as="h2">{String(value ?? 0)}</Heading>
      <Text>{label}</Text>
    </Stack>
  </Box>
);

const VERDICTS = [['flag', 'flag', '#E2483D'], ['review', 'review', '#FCA700'], ['noEvidence', 'no_evidence', '#8590A2'], ['pass', 'pass', '#22A06B']]
  .map(([count, outcome, color]) => [count, outcomeOf(outcome).label, color]);
const PALETTE = VERDICTS.map(([, key, value]) => ({ key, value }));
// What a finding asks the team to do; unrelated mistakes are private coaching and need no task.
const FINDING_LOOK = { changed: 'inprogress', disputed: 'moved' };

/** Until someone checks a draft, the tile says how its number comes about. */
const stoppedLabel = (drafts) => (drafts?.checked
  ? `wrong replies stopped before sending (${drafts.checked} drafts checked)`
  : 'wrong replies stopped before sending: check a draft on an open ticket');

const when = (iso) => (iso ? iso.replace('T', ' ').slice(0, 16) : '');
const ticketRows = (items) => items.map((x) => ({
  key: x.ticketKey,
  cells: [
    { key: 'k', content: <Link href={`/browse/${x.ticketKey}`}>{x.ticketKey}</Link> },
    { key: 'h', content: x.headline || '—' },
    { key: 't', content: when(x.gradedAt) },
  ],
}));
const headFor = (finding) => ({ cells: [{ key: 'k', content: 'Ticket', width: 14 }, { key: 'h', content: finding, width: 64 }, { key: 't', content: 'Graded (UTC)', width: 22 }] });
const ticketHead = headFor('Finding');

const App = () => {
  const context = useProductContext();
  // Queue page: the project in context. Global page (Apps menu): the project picked here.
  const contextProject = context?.extension?.project?.key;
  const [picked, setPicked] = useState(null);
  const [days, setDays] = useState(30);
  const projectKey = contextProject ?? picked ?? undefined;
  const [d, setD] = useState(null);
  const [live, setLive] = useState(0);

  // One loader per project and window, so live updates reload the window on screen (not a stale one).
  const load = useCallback(
    () => invoke('getDashboard', { projectKey, days }).then(setD).catch(() => setD({ error: true })),
    [projectKey, days],
  );
  useEffect(() => { if (context) load(); }, [context, load]);
  const shown = d?.projectKey;
  const timer = useRef(null);
  useEffect(() => {
    let sub;
    // The event only says which project changed; the numbers come from the permission-checked resolver.
    const onGraded = (event) => {
      if (timer.current || (event?.projectKey && event.projectKey !== shown)) return;
      timer.current = setTimeout(() => { timer.current = null; setLive((n) => n + 1); load(); }, RELOAD_AFTER_MS);
    };
    Promise.resolve(realtime.subscribeGlobal('replyproof-progress', onGraded)).then((s) => { sub = s; }).catch(() => {});
    return () => {
      clearTimeout(timer.current);
      timer.current = null;
      try { sub?.unsubscribe?.(); } catch { /* ignore */ }
    };
  }, [load, shown]);

  if (!d) return <Spinner label="Loading QA dashboard" />;
  if (d.unlicensed) return <SectionMessage appearance="warning"><Text>{d.error}</Text></SectionMessage>;
  if (d.error) return <SectionMessage appearance="error"><Text>ReplyProof could not load the dashboard.</Text></SectionMessage>;
  if (d.empty) return <SectionMessage appearance="information"><Text>No service project is configured yet. An admin can set one up (or create a sample desk) in Apps → ReplyProof settings.</Text></SectionMessage>;
  if (d.notConfigured) return <SectionMessage appearance="information"><Text>ReplyProof does not check {d.projectKey} yet. A Jira admin can add it under Apps → ReplyProof settings.</Text></SectionMessage>;
  if (d.forbidden) return <SectionMessage appearance="warning"><Text>You don’t have access to this project.</Text></SectionMessage>;

  const options = (d.projects ?? []).map((k) => ({ label: k, value: k }));
  const windows = [7, 30, 90].map((n) => ({ label: `Last ${n} days`, value: n }));
  const c = d.counts;
  const cal = d.calibration;
  const unchecked = notCheckedText(c);
  return (
    <Stack space="space.300">
      <Inline space="space.100" alignBlock="center">
        <Heading as="h2">Answer quality: {d.projectKey}</Heading>
        {live ? <Lozenge appearance="inprogress">Live</Lozenge> : null}
      </Inline>
      <Inline space="space.100">
        {!contextProject && options.length > 1 ? (
          <Box xcss={{ width: '200px' }}>
            <Select inputId="project" aria-label="Project" options={options} value={options.find((o) => o.value === d.projectKey)}
              onChange={(o) => o && setPicked(o.value)} />
          </Box>
        ) : null}
        <Box xcss={{ width: '200px' }}>
          <Select inputId="window" aria-label="Time window" options={windows} value={windows.find((o) => o.value === (d.days ?? days))}
            onChange={(o) => o && setDays(o.value)} />
        </Box>
      </Inline>
      <Inline space="space.150" alignBlock="stretch">
        <Stat label="resolved tickets checked" value={c.graded} />
        <Stat label="proven: a source backs every fact" value={c.pass} color="color.background.accent.green.subtlest" />
        <Stat label="need coaching" value={c.flag} color="color.background.accent.red.subtlest" />
        <Stat label="no proof found" value={c.noEvidence} color="color.background.accent.gray.subtlest" />
        <Stat label={stoppedLabel(d.drafts)} value={d.drafts?.caught ?? 0} color="color.background.accent.blue.subtlest" />
      </Inline>
      {unchecked ? <Text>{unchecked}</Text> : null}
      <Text>
        <Strong>Agreement with your QA team:</Strong>{' '}
        {cal?.rate == null ? 'no reviews yet (QA leads can Agree/Disagree on any ticket)' : `${Math.round(cal.rate * 100)}% of ${cal.agree + cal.disagree} reviews`}
        {d.sample ? ` · Sample desk: agrees with known answers ${Math.round((d.sample.rate ?? 0) * 100)}% (${d.sample.agreeWithLabel}/${d.sample.total})` : ''}
      </Text>
      {c.graded ? (
        <Inline space="space.200">
          <Box xcss={{ width: '50%' }}>
            <DonutChart title="Verdicts" height={260} hideMenu data={VERDICTS.map(([k, verdict]) => ({ verdict, replies: c[k] }))}
              colorAccessor="verdict" labelAccessor="verdict" valueAccessor="replies" colorPalette={PALETTE} />
          </Box>
          <Box xcss={{ width: '50%' }}>
            {d.reasons?.length ? (
              <HorizontalBarChart title="Why replies were wrong" height={260} hideMenu data={d.reasons} xAccessor="reason" yAccessor="replies" />
            ) : <Text>No wrong replies in this period.</Text>}
          </Box>
        </Inline>
      ) : null}
      {d.topArticles.length ? (
        <Stack space="space.100">
          <Heading as="h3">Articles behind the wrong answers</Heading>
          <DynamicTable
            head={{ cells: [{ key: 't', content: 'Article', width: 32 }, { key: 'm', content: 'What it means', width: 36 }, { key: 'n', content: 'Replies', width: 10 }, { key: 'a', content: 'Agents', width: 10 }, { key: 'r', content: 'Task', width: 12 }] }}
            rows={d.topArticles.map((a) => ({
              key: a.pageId,
              cells: [
                { key: 't', content: a.title },
                { key: 'm', content: <Lozenge appearance={FINDING_LOOK[a.finding] ?? 'default'} maxWidth="300px">{a.meaning}</Lozenge> },
                { key: 'n', content: String(a.contradictions) },
                { key: 'a', content: String(a.distinctAgents ?? '—') },
                { key: 'r', content: a.taskKey ? <Link href={`/browse/${a.taskKey}`}>{a.taskKey}</Link> : '—' },
              ],
            }))}
          />
        </Stack>
      ) : null}
      {d.fullLists ? null : <Text>The ticket lists below show your own tickets and sample tickets. QA leads and admins see every ticket.</Text>}
      <Stack space="space.100">
        <Heading as="h3">Recently flagged</Heading>
        <DynamicTable head={ticketHead} rows={ticketRows(d.recentFlags)} emptyView="Nothing flagged yet." />
      </Stack>
      {d.reviewQueue.length ? (
        <Stack space="space.100">
          <Heading as="h3">Needs a QA look</Heading>
          <DynamicTable head={ticketHead} rows={ticketRows(d.reviewQueue)} />
        </Stack>
      ) : null}
      {d.knowledgeGaps.length ? (
        <Stack space="space.100">
          <Heading as="h3">Told to customers, but written nowhere</Heading>
          <Text>No article or linked bug says these sentences. Correct them, or write the missing article.</Text>
          <DynamicTable head={headFor('What the customer was told')} rows={ticketRows(d.knowledgeGaps)} />
        </Stack>
      ) : null}
      <Text>Coaching cards are private to each agent and QA leads. There is no agent ranking.</Text>
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
