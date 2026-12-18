import React from 'react';
import { Box, Heading, Inline, Link, Lozenge, SectionMessage, Stack, Strong, Text } from '@forge/react';
import { confidenceOf, day, outcomeOf } from '../core/outcomes.js';

const half = { width: '50%' };

const Side = ({ title, color, children }) => (
  <Box xcss={half} padding="space.150" backgroundColor={color}>
    <Stack space="space.075"><Text><Strong>{title}</Strong></Text>{children}</Stack>
  </Box>
);

/** The source's side: what Confluence or Jira says, with its status or date and a link to check it. */
const Source = ({ card }) => {
  const isBug = card.source === 'bug';
  return (
    <Side title={isBug ? 'Jira says' : 'Confluence says'} color="color.background.accent.green.subtlest">
      <Text>{card.correct || 'Open the source to compare.'}</Text>
      <Inline space="space.100" alignBlock="center">
        {card.status ? <Lozenge appearance="moved">{card.status}</Lozenge> : null}
        {card.link ? <Link href={card.link} openNewTab>{card.sourceTitle}</Link> : null}
        {!isBug && card.updated ? <Text>updated {day(card.updated)}</Text> : null}
      </Inline>
    </Side>
  );
};

/**
 * One result, the same on every screen: the verdict, then the reply and the source side by side (the mistake, or the proof).
 * @param {{result:{outcome:string, card?:object|null, pContradicts?:number, pFalseFix?:number, confidence?:number}, saidBy?:string, label?:string}} props
 */
export const Finding = ({ result, saidBy = 'The agent said', label }) => {
  const { appearance, label: standard } = outcomeOf(result.outcome);
  const card = result.card;
  const confidence = result.confidence != null ? Math.round(result.confidence * 100) : confidenceOf(result);
  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance={appearance} isBold>{label ?? standard}</Lozenge>
        {card?.headline ? <Heading as="h4">{card.headline}</Heading> : null}
      </Inline>
      {card?.said && card.source ? (
        <Inline space="space.100" alignBlock="stretch">
          <Side title={saidBy} color={result.outcome === 'pass' ? 'color.background.accent.gray.subtlest' : 'color.background.accent.red.subtlest'}><Text>“{card.said}”</Text></Side>
          <Source card={card} />
        </Inline>
      ) : null}
      {card?.said && !card.source ? <Text><Strong>{saidBy}:</Strong> “{card.said}”</Text> : null}
      {card?.outdated ? (
        <SectionMessage appearance="information" title={`This was right until ${day(card.outdated.until)}`}>
          <Text>It is what version {card.outdated.version} of the article said. The article has changed since.</Text>
        </SectionMessage>
      ) : null}
      {card?.note ? <Text>{card.note}</Text> : null}
      {card?.backedBy ? (
        <Text>The rest is backed by {card.backedBy.link ? <Link href={card.backedBy.link} openNewTab>{card.backedBy.title}</Link> : `“${card.backedBy.title}”`}.</Text>
      ) : null}
      {result.outcome === 'review' ? <Text>The AI is only {confidence}% sure, so a person should decide.</Text> : null}
    </Stack>
  );
};
