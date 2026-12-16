import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, ButtonGroup, Heading, Inline, Label, SectionMessage, Spinner, Stack, Text, TextArea, useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { Finding } from './finding.jsx';

const DRAFT_LABEL = { flag: 'Do not send yet', review: 'Check this first', pass: 'Good to send', no_evidence: 'Nothing to check against' };

/** On an open ticket: check a reply against the articles and linked bugs before the customer reads it. */
const CheckBeforeYouSend = ({ issueKey }) => {
  const [reply, setReply] = useState('');
  const [state, setState] = useState(null); // { busy } | { error } | { result, checked }
  const check = async () => {
    setState({ busy: true });
    const r = await invoke('checkDraft', { issueKey, reply }).catch(() => ({ ok: false, error: 'The check did not finish. Try again in a moment.' }));
    setState(r.ok ? { result: r, checked: reply } : { error: r.error });
  };
  const result = state?.result;
  return (
    <Stack space="space.150">
      <Heading as="h4">Check before you send</Heading>
      <Label labelFor="draft">Your reply to the customer</Label>
      <TextArea id="draft" value={reply} placeholder="Paste or write your reply. Nothing is sent or saved." onChange={(e) => setReply(e.target.value)} />
      <Inline space="space.100" alignBlock="center">
        <Button appearance="primary" onClick={check} isDisabled={Boolean(state?.busy) || !reply.trim()}>Check this reply</Button>
        {state?.busy ? <Spinner size="small" label="Checking against your articles and bugs" /> : null}
      </Inline>
      {state?.error ? <SectionMessage appearance="warning"><Text>{state.error}</Text></SectionMessage> : null}
      {result ? <Finding result={result} saidBy="You wrote" label={DRAFT_LABEL[result.outcome]} /> : null}
      {result?.outcome === 'pass' ? <Text>Nothing in it contradicts your knowledge base or the linked bugs.</Text> : null}
      {result && state.checked !== reply ? <Text>You changed the reply since this check.</Text> : null}
    </Stack>
  );
};

const GradedReply = ({ issueKey, data, setData }) => {
  const [message, setMessage] = useState('');
  // After "Check again", look for the new result for a minute, then leave it to the user.
  const [recheckedFrom, setRecheckedFrom] = useState(null);
  useEffect(() => {
    if (!recheckedFrom) return undefined;
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      const d = await invoke('getTicketGrade', { issueKey }).catch(() => null);
      const isNew = d?.grade?.gradedAt && d.grade.gradedAt !== recheckedFrom;
      if (isNew) setData(d);
      if (isNew || tries >= 20) {
        setRecheckedFrom(null);
        setMessage(isNew ? 'Checked again just now.' : 'Still checking. Open this panel again in a minute.');
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [recheckedFrom, issueKey, setData]);

  const g = data.grade;
  const review = async (verdict) => {
    const r = await invoke('review', { issueKey, verdict });
    setMessage(r.ok ? 'Thanks, your review was saved. It counts towards the agreement with your QA team.' : r.error);
  };
  const recheck = async () => {
    const r = await invoke('recheck', { issueKey });
    setMessage(r.ok ? 'Checking again…' : r.error);
    if (r.ok) setRecheckedFrom(g.gradedAt);
  };
  if (g.private) return <Text>The QA result of this ticket is private to the agent and QA leads.</Text>;
  return (
    <Stack space="space.150">
      <Finding result={g} />
      {g.sampleAgent ? <Text>Sample ticket · {g.sampleAgent}</Text> : null}
      {data.canReview ? (
        <ButtonGroup>
          <Button onClick={() => review('agree')}>Agree</Button>
          <Button onClick={() => review('disagree')}>Disagree</Button>
          <Button onClick={recheck} isDisabled={Boolean(recheckedFrom)}>Check again</Button>
        </ButtonGroup>
      ) : null}
      {message ? <Text>{message}</Text> : null}
    </Stack>
  );
};

const App = () => {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;
  const [state, setState] = useState(null);
  const [data, setData] = useState(null);

  useEffect(() => {
    if (!issueKey) return;
    Promise.all([invoke('getTicketState', { issueKey }), invoke('getTicketGrade', { issueKey })])
      .then(([s, d]) => { setState(s); setData(d); })
      .catch(() => setState({ error: true }));
  }, [issueKey]);

  if (!state) return <Spinner label="Loading ReplyProof" />;
  if (state.error) return <SectionMessage appearance="error"><Text>ReplyProof could not load. Reload the page to try again.</Text></SectionMessage>;
  if (!state.checked && !data?.grade) return <Text>ReplyProof does not check this project yet. A Jira admin can add it in Apps → ReplyProof settings.</Text>;
  return (
    <Stack space="space.300">
      {state.checked && state.open && state.aiOn ? <CheckBeforeYouSend issueKey={issueKey} /> : null}
      {data?.grade ? <GradedReply issueKey={issueKey} data={data} setData={setData} /> : null}
      {!data?.grade && !state.open ? <Text>This ticket has not been checked yet. New resolutions are checked within a minute or two.</Text> : null}
      {!data?.grade && state.open && !state.aiOn ? <Text>AI checks are switched off on this site.</Text> : null}
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
