import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, Heading, Inline, Label, Link, SectionMessage, Select, Spinner, Stack, Strong, Text, TextArea, Textfield, Toggle, UserPicker,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { outcomeOf, storageText, usageText } from '../core/outcomes.js';
import { Finding } from './finding.jsx';

const toOptions = (items) => items.map((x) => ({ label: `${x.name} (${x.key})`, value: x.key }));
const pick = (options, keys) => options.filter((o) => keys.includes(o.value));

const EXAMPLE_QUESTION = 'I bought the annual plan 20 days ago. Can I still get a refund?';
const EXAMPLE_REPLY = 'Sorry, annual plans can only be refunded within 14 days of purchase.';

/** "Try your own reply": a real ticket through the real path, so testers can see nothing is hardcoded. */
const TryReply = () => {
  const [question, setQuestion] = useState(EXAMPLE_QUESTION);
  const [reply, setReply] = useState(EXAMPLE_REPLY);
  const [bugs, setBugs] = useState([]);
  const [bugKey, setBugKey] = useState(null);
  const [run, setRun] = useState(null); // { sending } | { key, grade?, timedOut? } | { error }

  useEffect(() => { invoke('sampleBugs').then((d) => setBugs(d.bugs ?? [])).catch(() => {}); }, []);
  useEffect(() => {
    if (!run?.key || run.grade) return undefined;
    let tries = 0;
    const t = setInterval(async () => {
      tries += 1;
      const d = await invoke('getTicketGrade', { issueKey: run.key }).catch(() => null);
      if (d?.grade && !d.grade.private) {
        setRun((x) => ({ ...x, grade: d.grade }));
        clearInterval(t);
      } else if (tries >= 30) {
        setRun((x) => ({ ...x, timedOut: true }));
        clearInterval(t);
      }
    }, 3000);
    return () => clearInterval(t);
  }, [run?.key, run?.grade]);

  const submit = async () => {
    setRun({ sending: true });
    const d = await invoke('tryReply', { question, reply, bugKey }).catch(() => ({ ok: false, error: 'ReplyProof could not file the ticket.' }));
    setRun(d.ok ? { key: d.key } : { error: d.error });
  };

  const g = run?.grade;
  const waiting = Boolean(run?.sending || (run?.key && !g && !run.timedOut));
  return (
    <Stack space="space.150">
      <Heading as="h3">Try your own reply</Heading>
      <Text>Write what a customer asked and what the agent answered. ReplyProof files it as a real ticket in the sample project, resolves it and grades it like any other ticket. Change one fact and try again.</Text>
      <Label labelFor="try-question">Customer question</Label>
      <TextArea id="try-question" value={question} onChange={(e) => setQuestion(e.target.value)} />
      <Label labelFor="try-reply">Agent reply</Label>
      <TextArea id="try-reply" value={reply} onChange={(e) => setReply(e.target.value)} />
      <Label labelFor="try-bug">Linked bug (optional, to check “it’s fixed” claims)</Label>
      <Select inputId="try-bug" isClearable options={bugs.map((b) => ({ label: `${b.key} · ${b.summary} · ${b.status}`, value: b.key }))}
        onChange={(o) => setBugKey(o?.value ?? null)} />
      <Inline space="space.100" alignBlock="center">
        <Button appearance="primary" onClick={submit} isDisabled={waiting}>Grade this reply</Button>
        {waiting ? <Spinner size="small" label="Grading" /> : null}
      </Inline>
      {run?.error ? <SectionMessage appearance="error"><Text>{run.error}</Text></SectionMessage> : null}
      {run?.key ? <Text>Filed as <Link href={`/browse/${run.key}`}>{run.key}</Link>{g ? '' : ' · grading, usually 10–30 seconds…'}</Text> : null}
      {run?.timedOut && !g ? <Text>Still grading. Open the ticket in a minute to see the result.</Text> : null}
      {g ? <Finding result={g} saidBy="Your reply said" /> : null}
    </Stack>
  );
};

const App = () => {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [notice, setNotice] = useState(null);
  const [target, setTarget] = useState({});
  const [sample, setSample] = useState(null);
  const [backfillDays, setBackfillDays] = useState(30);
  const [calibration, setCalibration] = useState(null);
  const [usage, setUsage] = useState(null);
  useEffect(() => {
    invoke('thresholdSuggestion').then(setCalibration).catch(() => {});
    invoke('aiUsage').then((r) => setUsage(r.ok ? r : null)).catch(() => {});
  }, []);

  const loadSample = () => invoke('sampleStatus').then(setSample).catch(() => {});
  useEffect(() => {
    invoke('getSettings').then((d) => { setData(d); setForm(d.settings ?? null); }).catch(() => setData({ error: 'ReplyProof could not load its settings.' }));
    loadSample();
  }, []);
  // Keep the status fresh while a run is busy, and while the sample tickets are still being graded.
  const st = sample?.status;
  const busy = st?.state === 'creating' || st?.state === 'removing';
  const grading = st?.state === 'created' && (sample?.accuracy?.recorded ?? 0) < (st.tickets ?? 0);
  useEffect(() => {
    if (!busy && !grading) return undefined;
    const t = setInterval(loadSample, busy ? 5000 : 10000);
    return () => clearInterval(t);
  }, [busy, grading]);

  if (data?.error) return <SectionMessage appearance="error"><Text>{data.error}</Text></SectionMessage>;
  if (!data || !form) return <Spinner label="Loading settings" />;
  // JSM service desks and Customer Service Management projects both count as support projects.
  const isSupport = (p) => p.type === 'service_desk' || p.type === 'customer_service';
  const serviceProjects = toOptions(data.projects.filter(isSupport));
  const otherProjects = toOptions(data.projects.filter((p) => !isSupport(p) && p.type !== 'product_discovery'));
  const spaces = toOptions(data.spaces);

  const save = async () => {
    const r = await invoke('saveSettings', {
      settings: {
        ...form, flagAt: Number(form.flagAt), reviewAt: Number(form.reviewAt), dailyCap: Number.parseInt(form.dailyCap, 10),
        retentionDays: Number.parseInt(form.retentionDays ?? 365, 10),
      },
    });
    setNotice(r.ok ? { appearance: 'success', text: 'Settings saved.' } : { appearance: 'error', text: (r.errors ?? [r.error ?? 'The settings could not be saved.']).join(' ') });
  };
  const testSubq = async () => {
    try {
      const r = await invoke('ping');
      setNotice(r.ok
        ? { appearance: 'success', text: `SubQ is reachable (test contradiction score ${Number(r.subq ?? 0).toFixed(2)}).` }
        : { appearance: 'error', text: r.error });
    } catch {
      setNotice({ appearance: 'error', text: 'SubQ could not be reached. Check the SUBQ_API_KEY variable.' });
    }
  };
  const retryFailed = async () => {
    const r = await invoke('retryFailed');
    setNotice(r.ok
      ? { appearance: 'information', text: r.count ? `Queued ${r.count} failed check${r.count === 1 ? '' : 's'} again.` : 'No failed checks to retry.' }
      : { appearance: 'error', text: r.error });
    loadSample();
  };
  const checkArticles = async () => {
    const r = await invoke('checkArticles');
    if (!r.ok) return setNotice({ appearance: 'error', text: r.error });
    return setNotice({
      appearance: 'information',
      text: r.flagged
        ? `${r.flagged} article${r.flagged === 1 ? ' needs' : 's need'} attention; ${r.created} new task${r.created === 1 ? '' : 's'} opened. See “Articles behind the wrong answers” on the dashboard.`
        : 'No article has a shared cause behind its wrong answers in the last 14 days.',
    });
  };
  const backfill = async () => {
    const r = await invoke('backfill', { days: backfillDays });
    if (!r.ok) return setNotice({ appearance: 'error', text: r.error });
    if (!r.queued && r.budgetLeft <= 0) return setNotice({ appearance: 'warning', text: "Today's AI budget is used up. Try again tomorrow, or raise the daily cap below." });
    const window = `the last ${backfillDays} days`;
    if (!r.queued) return setNotice({ appearance: 'success', text: r.alreadyChecked ? `Every ticket resolved in ${window} is already checked.` : `No tickets were resolved in ${window}.` });
    return setNotice({
      appearance: 'information',
      text: `Checking the ${r.queued} newest unchecked ticket${r.queued === 1 ? '' : 's'} from ${window}. Results appear on the dashboard as they finish.${r.more ? ' There are older ones too: run this again to continue.' : ''}`,
    });
  };
  // Progress shows on the "Sample desk:" line, which updates itself; a banner would stay after the job ends.
  const createSample = async () => {
    const r = await invoke('createSample', target);
    setNotice(r.ok ? null : { appearance: 'error', text: r.error });
    loadSample();
  };
  const removeSample = async () => {
    const r = await invoke('removeSample');
    setNotice(r.ok ? null : { appearance: 'error', text: r.error });
    loadSample();
  };

  const acc = sample?.accuracy;
  const statusText = (() => {
    switch (st?.state) {
      case 'creating': return `creating… ${sample.progress?.done ?? 0} of ${sample.progress?.of ?? '?'} articles, bugs and tickets${acc?.recorded ? ` · ${acc.recorded} replies checked` : ''} (about 4 minutes)`;
      case 'removing': return 'removing sample data…';
      case 'removed': return `removed${st.issues != null ? ` (${st.issues} issues, ${st.pages} pages)` : ''}.${st.kept?.length ? ` Kept because they were renamed: ${st.kept.join(', ')}.` : ''}`;
      case 'failed': return `creation failed: ${st.error ?? 'unknown error'}. Remove sample data, then try again.`;
      case 'remove_failed': return `removal failed: ${st.error ?? 'unknown error'}. Try removing again.`;
      case 'created': {
        const parts = [`${st.tickets ?? 0} tickets`, `${acc?.recorded ?? 0} of ${st.tickets ?? 0} graded`];
        if (acc?.total) parts.push(`agrees with the known answers on ${Math.round(acc.rate * 100)}% (${acc.agreeWithLabel}/${acc.total})`);
        if (acc?.reviewBand) parts.push(`${acc.reviewBand} sent to a human`);
        if (acc?.errors) parts.push(`${acc.errors} could not be checked`);
        if (acc?.manual) parts.push(`${acc.manual} left for manual review`);
        return parts.join(' · ');
      }
      default: return null;
    }
  })();
  return (
    <Stack space="space.300">
      {notice ? <SectionMessage appearance={notice.appearance}><Text>{notice.text}</Text></SectionMessage> : null}
      {data.licensed === false ? (
        <SectionMessage appearance="warning" title="ReplyProof is paused">
          <Text>The subscription on this site is not active, so replies are not checked and the dashboard, Rovo and MCP answer with this notice. Your settings and results are kept, and you can still remove the sample data. A site admin can renew it in Atlassian Administration, under Apps.</Text>
        </SectionMessage>
      ) : null}
      {data.confluence === false ? (
        <SectionMessage appearance="warning" title="Confluence is not connected">
          <Text>ReplyProof could not reach Confluence, so it cannot read your knowledge articles or create the sample desk. To connect it, install ReplyProof again the way you installed it, tick Confluence and click Install: Confluence joins this installation and nothing is lost. Until then, replies are checked against linked Jira bugs only.</Text>
        </SectionMessage>
      ) : null}

      <Stack space="space.150">
        <Heading as="h3">Try it with a sample service desk</Heading>
        <Text>Creates 6 knowledge articles (one of them with an older version), 5 bugs, 60 tickets with known right and wrong answers, and 3 open tickets to try “Check before you send” on. Everything is prefixed [Sample], and removing it deletes only what was created.</Text>
        <Label labelFor="sample-jsm">Service project for sample tickets</Label>
        <Select inputId="sample-jsm" placeholder="Choose where the tickets go" options={serviceProjects} onChange={(o) => setTarget((t) => ({ ...t, jsmProjectKey: o?.value }))} />
        <Label labelFor="sample-eng">Engineering project for sample bugs</Label>
        <Select inputId="sample-eng" placeholder="Choose where the bugs go" options={otherProjects} onChange={(o) => setTarget((t) => ({ ...t, bugProjectKey: o?.value }))} />
        <Label labelFor="sample-space">Confluence space for sample articles</Label>
        <Select inputId="sample-space" placeholder="Choose where the articles go" options={spaces} onChange={(o) => setTarget((t) => ({ ...t, spaceKey: o?.value }))} />
        <Inline space="space.100">
          <Button appearance="primary" onClick={createSample} isDisabled={sample?.canCreate === false}>Create sample service desk</Button>
          <Button onClick={removeSample} isDisabled={sample?.canRemove === false}>Remove sample data</Button>
        </Inline>
        {statusText ? (
          <Text>
            <Strong>Sample desk:</Strong> {statusText}
          </Text>
        ) : null}
        {st?.state === 'created' && st.openTickets?.length ? (
          <Stack space="space.050">
            <Text><Strong>Try “Check before you send”</Strong> on one of these open tickets (click the ReplyProof QA icon under the title):</Text>
            {st.openTickets.map((t) => <Text key={t.key}><Link href={`/browse/${t.key}`} openNewTab>{t.key}</Link> {t.title}</Text>)}
          </Stack>
        ) : null}
        {st?.state === 'created' && grading ? <Text>Grading runs in the background; this line updates by itself.</Text> : null}
        {acc?.disagreements?.length ? (
          <Text>
            Disagrees with the known answer on:{' '}
            {acc.disagreements.map((x, i) => (
              <React.Fragment key={x.ticketKey}>
                {i ? ', ' : ''}<Link href={`/browse/${x.ticketKey}`}>{x.ticketKey}</Link> (expected “{outcomeOf(x.expected).label}”, got “{outcomeOf(x.got).label}”)
              </React.Fragment>
            ))}
          </Text>
        ) : null}
      </Stack>

      {st?.state === 'created' ? <TryReply /> : null}

      <Stack space="space.150">
        <Heading as="h3">What to check</Heading>
        <Label labelFor="projects">Service projects to grade</Label>
        <Select inputId="projects" isMulti options={serviceProjects} value={pick(serviceProjects, form.projects)}
          onChange={(v) => setForm((f) => ({ ...f, projects: (v ?? []).map((o) => o.value) }))} />
        <Label labelFor="spaces">Knowledge base spaces</Label>
        <Select inputId="spaces" isMulti options={spaces} value={pick(spaces, form.spaces)}
          onChange={(v) => setForm((f) => ({ ...f, spaces: (v ?? []).map((o) => o.value) }))} />
        <UserPicker label="QA leads (see every coaching card and can agree or disagree with results)" name="qaLeads" isMulti
          defaultValue={form.qaLeads ?? []}
          onChange={(v) => {
            const list = Array.isArray(v) ? v : v ? [v] : [];
            setForm((f) => ({ ...f, qaLeads: list.map((u) => u.id).filter(Boolean) }));
          }} />
        <Text>New resolutions are checked automatically. To check tickets resolved before you set ReplyProof up, save, then:</Text>
        <Inline space="space.100" alignBlock="center">
          <Select inputId="backfill-days" aria-label="Time window"
            options={[7, 30, 90].map((n) => ({ label: `Last ${n} days`, value: n }))}
            value={{ label: `Last ${backfillDays} days`, value: backfillDays }} onChange={(o) => o && setBackfillDays(o.value)} />
          <Button onClick={backfill}>Check recent tickets</Button>
        </Inline>
      </Stack>

      <Stack space="space.150">
        <Heading as="h3">Decisions, budget and data</Heading>
        <Label labelFor="flagAt">Flag when confidence is at least (0–1)</Label>
        <Textfield id="flagAt" value={String(form.flagAt)} onChange={(e) => setForm((f) => ({ ...f, flagAt: e.target.value }))} />
        {calibration?.ok && !calibration.ready ? (
          <Text>Calibrate to your team: after {calibration.needed} QA reviews (Agree/Disagree on tickets) ReplyProof suggests the threshold that matches your team best. Reviews so far: {calibration.reviewed}.</Text>
        ) : null}
        {calibration?.ok && calibration.ready ? (
          <Inline space="space.100" alignBlock="center">
            <Text>
              From {calibration.reviewed} QA reviews: at {calibration.current.threshold} ReplyProof agrees with your team {Math.round(calibration.current.agreement * 100)}% of the time
              {calibration.suggested.threshold !== calibration.current.threshold
                ? `; at ${calibration.suggested.threshold} it would agree ${Math.round(calibration.suggested.agreement * 100)}%.`
                : '. That is already the best setting.'}
            </Text>
            {calibration.suggested.threshold !== calibration.current.threshold ? (
              <Button onClick={() => setForm((f) => ({ ...f, flagAt: calibration.suggested.threshold }))}>Use {calibration.suggested.threshold}</Button>
            ) : null}
          </Inline>
        ) : null}
        <Label labelFor="reviewAt">Send to a human when confidence is at least (0–1)</Label>
        <Textfield id="reviewAt" value={String(form.reviewAt)} onChange={(e) => setForm((f) => ({ ...f, reviewAt: e.target.value }))} />
        <Label labelFor="dailyCap">AI checks per day (budget cap)</Label>
        <Textfield id="dailyCap" value={String(form.dailyCap)} onChange={(e) => setForm((f) => ({ ...f, dailyCap: e.target.value }))} />
        <Label labelFor="retentionDays">Keep QA results for (days, 30–3650)</Label>
        <Textfield id="retentionDays" value={String(form.retentionDays ?? 365)} onChange={(e) => setForm((f) => ({ ...f, retentionDays: e.target.value }))} />
        <Inline space="space.100" alignBlock="center">
          <Toggle id="externalAi" isChecked={form.externalAi} onChange={() => setForm((f) => ({ ...f, externalAi: !f.externalAi }))} />
          <Label labelFor="externalAi">Use SubQ AI (off = nothing leaves this site, tickets go to manual review)</Label>
        </Inline>
        <Text>Before sending, ReplyProof replaces e-mail addresses, phone and card numbers, IP addresses and keys with placeholders. Names and other details in the text are sent.</Text>
        {usage ? <Text>{usageText(usage)}. {storageText(usage.stored)}.</Text> : null}
        <Inline space="space.100">
          <Button appearance="primary" onClick={save}>Save settings</Button>
          <Button onClick={testSubq}>Test SubQ connection</Button>
          <Button onClick={retryFailed}>Retry failed checks</Button>
          <Button onClick={checkArticles}>Check knowledge articles now</Button>
        </Inline>
      </Stack>
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
