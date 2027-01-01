import React, { useState } from "react";
import { ActivityIndicator, View } from "react-native";
import {
  awaitsPayout, costWarning, daysText, leavingText, roomToStake, stakeAmountText, stakeDateText, stakeFacts, stakePositionWith, stakingActionCall, stakingReview, validatorName, validatorStatus,
  type LeavingStake, type OwnStake, type StakeAmountAction, type StakePosition, type StakingFunds, type StakingOverview, type StakingValidator
} from "@xian-tech/client";
import { Banner, Empty, Pill, Statement } from "../../components/Banner";
import { Button } from "../../components/Button";
import { Card, Fact } from "../../components/Card";
import { Input } from "../../components/Input";
import { Group, Row } from "../../components/Row";
import { AccountSeal } from "../../components/Seal";
import { Txt } from "../../components/Txt";
import { typedDecimal } from "../../lib/typed-decimal";
import { ReviewFees } from "../../components/ReviewFees";
import type { AccountStaking } from "../../lib/use-staking";
import { useColors } from "../../theme";
import type { At } from "./steps";

/** Rows of a long list that are drawn at once. */
const ROWS_AT_ONCE = 25;
const SEAL = 72;

const xian = (amount: string) => `${stakeAmountText(amount)} XIAN`;
/** For a list, where the fraction only takes the place of something useful. */
const wholeXian = (amount: string) => xian(amount.split(".")[0]!);
const shortAddress = ({ account }: StakingValidator) => validatorName({ name: null, account } as StakingValidator);

function Warnings({ of }: { of: (string | null)[] }) {
  return <>{of.map((text) => text && <Banner key={text} tone="warning">{text}</Banner>)}</>;
}

function Facts({ of }: { of: string[] }) {
  return (
    <View style={{ gap: 8 }}>
      {of.map((fact) => (
        <View key={fact} style={{ flexDirection: "row", gap: 10 }}>
          <Txt tone="muted" accessibilityElementsHidden importantForAccessibility="no">•</Txt>
          <Txt style={{ flex: 1 }}>{fact}</Txt>
        </View>
      ))}
    </View>
  );
}

/** A list that shows its first rows, and more when asked. */
function LongGroup({ title, children }: { title?: string; children: React.ReactElement[] }) {
  const [limit, setLimit] = useState(ROWS_AT_ONCE);
  const rest = children.length - limit;
  return (
    <Group title={title}>
      {children.slice(0, limit)}
      {rest > 0 && <Row title="Show more" note={`${rest} more`} icon="list" onPress={() => setLimit(limit + ROWS_AT_ONCE)} />}
    </Group>
  );
}

/** Before the first answer, without one, and where there is no staking. */
export function Unknown({ overview, error, retry }: Pick<AccountStaking, "error"> & { overview: null | undefined; retry: () => void }) {
  const colors = useColors();
  if (overview === null) return <Empty icon="layers" title="No staking here">This network has no staking that the wallet can use.</Empty>;
  if (error !== null) {
    return (
      <Banner tone="warning" action={<Button small title="Try again" variant="secondary" onPress={retry} />}>
        {`Your stake could not be loaded, so its amounts are unknown. ${error}`}
      </Banner>
    );
  }
  return (
    <View style={{ alignItems: "center", gap: 14, paddingVertical: 36 }}>
      <ActivityIndicator color={colors.muted} />
      <Txt tone="muted">Loading your stake…</Txt>
    </View>
  );
}

/* ── Overview ──────────────────────────────────────────────── */

interface OverviewProps extends Pick<AccountStaking, "received" | "error"> {
  overview: StakingOverview;
  busy: boolean;
  open: (account: string) => void;
  fetch: (id: number) => void;
}

export function Overview({ overview, received, error, busy, open, fetch }: OverviewProps) {
  const { positions, leaving, own } = overview;
  const ready = leaving.filter((entry) => awaitsPayout(entry));
  const waiting = leaving.filter((entry) => !ready.includes(entry));
  return (
    <>
      {error !== null && <Banner tone="warning">{`Your stake could not be refreshed, so these amounts can be old. ${error}`}</Banner>}
      <LongGroup title="Ready to move to your wallet">
        {ready.map((entry) => <LeavingRow key={entry.id} entry={entry} busy={busy} fetch={fetch} />)}
      </LongGroup>
      {positions.length + leaving.length > 0
        ? <Totals overview={overview} received={received} />
        : (
          <Empty icon="layers" title="Nothing staked yet">
            Stake XIAN with a validator, one of the computers that run the network, and get a part of the fees people pay.
          </Empty>
        )}
      <Group title="Your stake">
        {positions.map((position) => <PositionRow key={position.validator.account} position={position} open={open} />)}
      </Group>
      <LongGroup title="On its way out">
        {waiting.map((entry) => <LeavingRow key={entry.id} entry={entry} busy={busy} fetch={fetch} />)}
      </LongGroup>
      {own && <OwnValidator own={own} />}
    </>
  );
}

function Totals({ overview: { totals }, received }: Pick<OverviewProps, "overview" | "received">) {
  return (
    <>
      <Card>
        <Fact label="Staked" value={xian(totals.staked)} />
        <Fact label="Rewards to collect" value={xian(totals.rewards)} />
        <Fact label="On its way out" value={xian(totals.leaving)} />
        <Fact label="Rewards received so far" value={received === undefined ? "…" : received === null ? "unknown" : xian(received)} />
      </Card>
      {received === null && <Txt kind="note" tone="muted">This node keeps no history, so it can't tell how much you have received so far.</Txt>}
    </>
  );
}

function PositionRow({ position: { validator, amount, rewards }, open }: { position: StakePosition; open: OverviewProps["open"] }) {
  const { label, text } = validatorStatus(validator);
  return (
    <Row
      title={validatorName(validator)}
      note={`${xian(amount)} · Rewards ${stakeAmountText(rewards)}`}
      noteLines={2}
      lead={<AccountSeal address={validator.account} />}
      attention={text ? label : undefined}
      leads="in"
      onPress={() => open(validator.account)}
    />
  );
}

/** Taken out stake: when it is free, why it is not, or the way to fetch it. */
function LeavingRow({ entry, busy, fetch }: { entry: LeavingStake } & Pick<OverviewProps, "busy" | "fetch">) {
  const row = {
    title: xian(entry.amount),
    note: `${leavingText(entry)} From ${entry.own ? "your own stake" : validatorName(entry.validator)}`,
    noteLines: 3,
    icon: "clock" as const
  };
  if (!awaitsPayout(entry)) return <Row {...row} />;
  return <Row {...row} end={<Pill tone="ok">Move to wallet</Pill>} disabled={busy} onPress={() => fetch(entry.id)} />;
}

function OwnValidator({ own: { validator, amount, bonus, bonusUntil } }: { own: OwnStake }) {
  const { label, text } = validatorStatus(validator);
  return (
    <>
      <Card title="Your own validator">
        <Fact label="Own stake" value={xian(amount)} />
        {bonus !== "0" && bonusUntil !== null && <Fact label="Locked part" value={`${xian(bonus)} until ${stakeDateText(bonusUntil)}`} />}
        <Fact label="Stake of everybody" value={xian(validator.total)} />
        <Fact label="State" value={label} tone={text ? "warning" : undefined} />
      </Card>
      <Txt kind="note" tone="muted">This account is a validator itself. Its own stake is managed with the validator's tools, not here.</Txt>
    </>
  );
}

/* ── Validators ────────────────────────────────────────────── */

export function ValidatorList({ validators, open }: { validators: StakingValidator[]; open: (account: string) => void }) {
  if (validators.length === 0) return <Empty icon="layers" title="No validators">Nobody else runs a validator on this network yet.</Empty>;
  const row = (validator: StakingValidator) => {
    const { label, text } = validatorStatus(validator);
    return (
      <Row
        key={validator.account}
        title={validatorName(validator)}
        note={`Keeps ${validator.fee} % · ${wholeXian(validator.total)} staked${validator.name ? ` · ${shortAddress(validator)}` : ""}`}
        noteLines={3}
        lead={<AccountSeal address={validator.account} />}
        attention={text ? label : undefined}
        leads="in"
        disabled={!validator.open}
        onPress={() => open(validator.account)}
      />
    );
  };
  return (
    <>
      <Txt kind="note" tone="muted">
        Validators run the network. Each keeps a part of the rewards for itself. Anybody can choose any name, so compare the address if you look for somebody you know.
      </Txt>
      <LongGroup>{validators.filter((validator) => validator.open).map(row)}</LongGroup>
      <LongGroup title="Take no new stake now">{validators.filter((validator) => !validator.open).map(row)}</LongGroup>
    </>
  );
}

interface ValidatorPageProps {
  overview: StakingOverview;
  validator: StakingValidator;
  busy: boolean;
  openAmount: (kind: StakeAmountAction["kind"]) => void;
  collect: () => void;
}

export function ValidatorPage({ overview, validator, busy, openAmount, collect }: ValidatorPageProps) {
  const position = stakePositionWith(overview, validator.account);
  const { label, text } = validatorStatus(validator);
  return (
    <>
      <Statement
        lead={<AccountSeal address={validator.account} size={SEAL} />}
        title={validatorName(validator)}
        note={position && `You have ${xian(position.amount)} here`}
      />
      <Warnings of={[text]} />
      <Group>
        {validator.open && (
          <Row title={position ? "Stake more" : "Stake here"} note="XIAN from your wallet" icon="plus" leads="in" disabled={busy} onPress={() => openAmount("stake")} />
        )}
        {position && position.rewards !== "0" && (
          <Row title="Collect rewards" note={xian(position.rewards)} icon="gift" leads="in" disabled={busy} onPress={collect} />
        )}
        {position && (
          <Row title="Take out" note={`Free after ${daysText(overview.terms.days)}`} icon="arrow-down" leads="in" disabled={busy || validator.penalty} onPress={() => openAmount("takeOut")} />
        )}
      </Group>
      {position && <Card title="Your stake"><PositionFacts position={position} /></Card>}
      <Card title="Validator">
        <Fact label="State" value={label} />
        <Fact label="Keeps of the rewards" value={`${validator.fee} %`} />
        <Fact label="Stake of everybody" value={xian(validator.total)} />
        <Fact label="Address" value={validator.account} mono />
      </Card>
    </>
  );
}

function PositionFacts({ position: { amount, rewards, rewardsTo } }: { position: StakePosition }) {
  return (
    <>
      <Fact label="Worth now" value={xian(amount)} />
      <Fact label="Rewards to collect" value={xian(rewards)} />
      {rewardsTo && <Fact label="Rewards go to" value={rewardsTo} mono tone="warning" />}
    </>
  );
}

/* ── One step at a time ────────────────────────────────────── */

interface AmountPageProps {
  funds: StakingFunds;
  overview: StakingOverview;
  validator: StakingValidator;
  kind: StakeAmountAction["kind"];
  busy: boolean;
  /** Null takes out everything. */
  enter: (typed: string | null) => void;
  retry: () => void;
}

export function AmountPage({ funds, overview, validator, kind, busy, enter, retry }: AmountPageProps) {
  const position = stakePositionWith(overview, validator.account);
  if (kind === "stake") {
    const room = roomToStake(funds, validator.account);
    if (!room) {
      return (
        <Banner tone="warning" action={<Button small title="Try again" variant="secondary" onPress={retry} />}>
          Your balance or the network fee is unknown at the moment, so the wallet can't tell how much has to stay for fees.
        </Banner>
      );
    }
    const stays = `${xian(room.reserve)} stay in your wallet, so that you can always pay for taking it out again`;
    if (room.max === "0") {
      return <Banner tone="warning">{`You have ${xian(funds.balance!)}. Staking costs up to ${xian(room.fee)}, and ${stays}. So there is nothing left to stake.`}</Banner>;
    }
    const hint = `You can stake up to ${xian(room.max)}. ${stays}, and staking costs up to ${xian(room.fee)}.`;
    return <AmountForm kind={kind} validator={validator} position={position} hint={hint} most={room.max} busy={busy} enter={enter} />;
  }
  if (!position) return <Banner tone="warning">You have no stake here.</Banner>;
  return <AmountForm kind={kind} validator={validator} position={position} hint={`You have ${xian(position.amount)} here.`} busy={busy} enter={enter} />;
}

interface AmountFormProps extends Pick<AmountPageProps, "kind" | "validator" | "busy" | "enter"> {
  position: StakePosition | undefined;
  hint: string;
  /** What the field takes at most, if a button fills it in. */
  most?: string;
}

function AmountForm({ kind, validator, position, hint, most, busy, enter }: AmountFormProps) {
  const [amount, setAmount] = useState("");
  return (
    <>
      <Card>
        <Input
          label="Amount in XIAN"
          value={amount}
          onChangeText={(text) => setAmount((before) => typedDecimal(before, text))}
          placeholder="0"
          keyboardType="decimal-pad"
        />
        <Txt kind="note" tone="muted">{hint}</Txt>
        {most
          ? <Button small title="Use the most" variant="secondary" disabled={busy} onPress={() => setAmount(most)} />
          : <Button small title="Take out everything" variant="secondary" disabled={busy} onPress={() => enter(null)} />}
        <Button title="Next" loading={busy} onPress={() => enter(amount)} />
      </Card>
      <Card>
        <Fact label={kind === "stake" ? "With" : "From"} value={validatorName(validator)} />
        {position && <PositionFacts position={position} />}
      </Card>
      {position && position.rewards !== "0" && <Txt kind="note" tone="muted">The open rewards are paid out as well.</Txt>}
    </>
  );
}

export function AllowPage({ funds, overview, validator, amount }: Pick<AmountPageProps, "funds" | "overview" | "validator"> & { amount: string }) {
  const room = roomToStake(funds, validator.account);
  return (
    <>
      <StepStatement title="You stake" amount={xian(amount)} note={`with ${validatorName(validator)}`} />
      <Facts of={stakeFacts(overview.terms, validator)} />
      <Warnings of={[validatorStatus(validator).text, costWarning("stake", amount, 0, funds.chiRate)]} />
      <Card>
        <Fact label="Fees of both steps" value={room ? `up to ${xian(room.fee)}` : "unknown"} />
        {room && <Fact label="Stays for taking out" value={`at least ${xian(room.reserve)}`} />}
      </Card>
      <Txt kind="note" tone="muted">Step 1 of 2: allow the staking contract to take exactly this amount. Nothing is staked before step 2.</Txt>
    </>
  );
}

function StepStatement({ title, amount, note }: { title: string; amount: string; note: string | null }) {
  return (
    <View style={{ alignItems: "center", gap: 6, paddingVertical: 14 }}>
      <Txt tone="muted">{title}</Txt>
      <Txt kind="display" center adjustsFontSizeToFit numberOfLines={1}>{amount}</Txt>
      {note && <Txt tone="muted" center>{note}</Txt>}
    </View>
  );
}

export function ReviewPage({ overview, balance, step: { action, estimate, feePolicy } }: { overview: StakingOverview; balance: string | null; step: At<"review"> }) {
  const review = stakingReview(overview, action, { chi: estimate.supply, feePolicy, chiRate: feePolicy.txFeeMode === "paid_metered" ? feePolicy.chiRate : null, balance });
  if (!review) return <Banner tone="warning">This has changed in the meantime. Go back and look again.</Banner>;
  const call = stakingActionCall(action);
  return (
    <>
      <StepStatement {...review} />
      <Facts of={review.facts} />
      <Warnings of={review.warnings} />
      <Card title="Transaction summary">
        {review.rows.map(({ label, value, address }) => <Fact key={label} label={label} value={value} mono={address} tone={address && "warning"} />)}
        <ReviewFees estimate={estimate} policy={feePolicy} />
        <Fact label="Call" value={`${call.contract}.${call.function}`} mono />
      </Card>
      {action.kind === "stake" && <Txt kind="note" tone="muted">Step 2 of 2: this stakes the amount.</Txt>}
    </>
  );
}
