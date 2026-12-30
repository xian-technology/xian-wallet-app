import React, { useState } from "react";
import { ActivityIndicator, Pressable, useWindowDimensions, View } from "react-native";
import { namePrice, type NameOffer, type NameTerm, type NftPicture, type OwnedName } from "@xian-tech/client";
import { Banner, Empty, Pill, Statement } from "../../components/Banner";
import { Button } from "../../components/Button";
import { Card, Fact } from "../../components/Card";
import { Disclosure } from "../../components/Disclosure";
import { CODE_INPUT, Input } from "../../components/Input";
import { Group, Row, type RowProps } from "../../components/Row";
import { AccountSeal } from "../../components/Seal";
import { Txt } from "../../components/Txt";
import { lightTap } from "../../lib/haptics";
import { formatFee } from "../../lib/unused-chi";
import type { AccountNames } from "../../lib/use-names";
import { GUTTER, RADIUS, themed, useColors } from "../../theme";
import { xian } from "./actions";
import { callOf, isApproved, isPaid, textOf, type NamesStep, type PaidNameChange } from "./changes";

const DAY_MS = 86_400_000;
const SEAL = 72;
const TILE_GAP = 10;

const period = (days: number) => (days === 365 ? "1 year" : days === 1 ? "1 day" : `${days} days`);
const terms = (offer: NameOffer) => `${xian(offer.price)} for ${period(offer.days)}`;
const allTerms = (offer: NameOffer) => terms(offer) + (offer.foreverPrice === null ? "" : ` or ${xian(offer.foreverPrice)} forever`);
const time = (offer: NameOffer, term: NameTerm) => (term === "forever" ? "Forever" : period(offer.days));
const day = (time: Date | number) => new Date(time).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const expiresSoon = ({ expires }: OwnedName) => expires instanceof Date && expires.getTime() - Date.now() <= 30 * DAY_MS;

function until({ expires }: OwnedName, text: { waiting: string; date: string }): string {
  if (expires === null) return text.waiting;
  return expires === "forever" ? "Yours forever" : `${text.date} ${day(expires)}`;
}

function Loading({ label }: { label: string }) {
  const colors = useColors();
  return (
    <View style={{ alignItems: "center", gap: 14, paddingVertical: 36 }}>
      <ActivityIndicator color={colors.muted} />
      <Txt tone="muted">{label}</Txt>
    </View>
  );
}

interface NameListProps extends Partial<AccountNames> {
  account: string;
  error: string | null;
  busy: boolean;
  retry: () => void;
  open: (name: string) => void;
  lookUp: (text: string) => void;
}

export function NameList({ account, offer, owned, error, busy, retry, open, lookUp }: NameListProps) {
  if (error !== null) {
    return (
      <Banner tone="warning" action={<Button small title="Try again" variant="secondary" onPress={retry} />}>
        {`The names could not be loaded. ${error}`}
      </Banner>
    );
  }
  if (offer === undefined || !owned) return <Loading label="Loading names…" />;
  if (!offer) return <Empty icon="tag" title="No names here">This network has no name registry.</Empty>;
  return (
    <>
      <Group>
        {owned.names.map((name) => (
          <Row
            key={name.name}
            title={name.name}
            note={until(name, { waiting: "Starts with the next block", date: "Until" })}
            lead={<AccountSeal address={account} image={name.image} />}
            attention={expiresSoon(name) ? "Expires soon" : undefined}
            end={name.primary && <Pill tone="muted">Primary</Pill>}
            leads="in"
            onPress={() => open(name.name)}
          />
        ))}
      </Group>
      {!owned.complete && (
        <Txt kind="note" tone="muted">
          This node keeps no index, so names may be missing here. Look up a name of yours to add it.
        </Txt>
      )}
      <NameSearch offer={offer} first={owned.names.length === 0} busy={busy} lookUp={lookUp} />
    </>
  );
}

function NameSearch({ offer, first, busy, lookUp }: { offer: NameOffer; first: boolean } & Pick<NameListProps, "busy" | "lookUp">) {
  const [text, setText] = useState("");
  const { title, hint } = offer.open
    ? { title: first ? "Get a name" : "Get another name", hint: `A free name costs ${allTerms(offer)}. It has 3 to 32 characters: a to z and digits.` }
    : { title: "Look up a name", hint: "This network does not register new names at the moment." };
  const ready = text.trim() !== "" && !busy;
  return (
    <Card title={title} subtitle={first ? "With a name, others can pay you without your address." : undefined}>
      <Input
        {...CODE_INPUT}
        mono
        label="Name"
        value={text}
        onChangeText={setText}
        placeholder="e.g. alice"
        returnKeyType="search"
        onSubmitEditing={() => { if (ready) lookUp(text); }}
      />
      <Txt kind="note" tone="muted">{hint}</Txt>
      <Button title="Look up" variant={first && offer.open ? "primary" : "secondary"} loading={busy} disabled={!ready} onPress={() => lookUp(text)} />
    </Card>
  );
}

interface NamePageProps {
  account: string;
  name: OwnedName;
  offer: NameOffer | null | undefined;
  busy: boolean;
  choose: () => void;
  openPictures: () => void;
  renew: () => void;
}

export function NamePage({ account, name, offer, busy, choose, openPictures, renew }: NamePageProps) {
  const waiting = name.expires === null;
  const soon = expiresSoon(name);
  const row = (props: RowProps) => <Row key={props.title} {...props} leads="in" disabled={waiting || busy} />;
  const renewal = offer && name.expires !== "forever" && row({
    ...(offer.foreverPrice === null
      ? { title: "Renew", note: terms(offer) }
      : { title: "Renew or keep forever", note: `From ${xian(offer.price)}` }),
    icon: "repeat",
    onPress: renew
  });
  return (
    <>
      <Statement
        lead={<AccountSeal address={account} image={name.image} size={SEAL} />}
        title={name.name}
        note={until(name, { waiting: "Registered", date: "Yours until" })}
      >
        {name.primary && <Pill tone="muted">Primary name</Pill>}
      </Statement>
      {waiting && <Banner tone="muted">The new period starts with the next block. You can change the name in a moment.</Banner>}
      {soon && <Banner tone="warning">This name expires soon. Renew it, or others can register it.</Banner>}
      <Group>
        {soon && renewal}
        {!name.primary && row({ title: "Use as my name", note: "Wallets show it instead of your address", icon: "check", onPress: choose })}
        {row({ title: "Picture", note: "One of your NFTs", icon: "image", onPress: openPictures })}
        {!soon && renewal}
      </Group>
    </>
  );
}

interface OfferPageProps {
  account: string;
  change: PaidNameChange;
  owned: OwnedName | undefined;
  offer: NameOffer;
  balance: string | null | undefined;
  choose: (term: NameTerm) => void;
}

const TERMS = ["period", "forever"] as const;
const TERM_NOTES = {
  register: { period: "Renew it whenever you like", forever: "Pay once, never renew" },
  renew: { period: "Added to the time that is left", forever: "Pay once, never renew" }
} as const;

export function OfferPage({ account, change, owned, offer, balance, choose }: OfferPageProps) {
  const { term } = change;
  // A renewal adds to the time that is left.
  const start = owned?.expires instanceof Date ? owned.expires.getTime() : Date.now();
  return (
    <>
      <Statement
        lead={<AccountSeal address={account} image={owned?.image} size={SEAL} />}
        title={change.name}
        note={change.kind === "renew" ? "Renew it before it expires, or others can register it" : "This name is free"}
      />
      {offer.foreverPrice !== null && (
        <Group title="How long">
          {TERMS.map((option) => (
            <Row
              key={option}
              title={time(offer, option)}
              note={TERM_NOTES[change.kind][option]}
              value={xian(namePrice(offer, option))}
              // Keeps the prices in line beside the check mark.
              end={option !== term && <View style={{ width: 19 }} />}
              selected={option === term}
              onPress={() => choose(option)}
            />
          ))}
        </Group>
      )}
      {change.kind === "renew" && term === "forever" && (
        <Txt kind="note" tone="muted">Forever costs the full price. The time you already paid for is not deducted.</Txt>
      )}
      <Card>
        {offer.foreverPrice === null && <PriceFacts offer={offer} term={term} />}
        {term === "period" && <Fact label="Yours until" value={day(start + offer.days * DAY_MS)} />}
        <Fact label="You have" value={xian(balance)} />
      </Card>
      <Txt kind="note" tone="muted">
        {isApproved(offer, term)
          ? "Step 2 of 2: the registry may take the price from your account. Next you see the fee."
          : "Step 1 of 2: allow the registry to take the price from your account. Each step has a network fee."}
      </Txt>
    </>
  );
}

function PriceFacts({ offer, term }: { offer: NameOffer; term: NameTerm }) {
  return (
    <>
      <Fact label="Price" value={xian(namePrice(offer, term))} />
      <Fact label="Period" value={time(offer, term)} />
    </>
  );
}

interface PicturesPageProps {
  account: string;
  /** What the name shows now. */
  avatar: string | null;
  /** Null while they are looked for. */
  pictures: NftPicture[] | null;
  busy: boolean;
  pick: (picture: NftPicture) => void;
  lookUp: (text: string) => void;
  remove: () => void;
}

export function PicturesPage({ account, avatar, pictures, busy, pick, lookUp, remove }: PicturesPageProps) {
  const form = <PictureForm busy={busy} lookUp={lookUp} />;
  return (
    <>
      {pictures === null && <Loading label="Looking for your NFTs…" />}
      {pictures?.length === 0 && <Empty icon="image" title="No NFTs found">If you own one, enter its collection and token below.</Empty>}
      {pictures !== null && pictures.length > 0 && <PictureTiles account={account} avatar={avatar} pictures={pictures} busy={busy} pick={pick} />}
      {avatar !== null && (
        <Group>
          <Row title="Remove picture" note="Your NFT stays yours" icon="trash-2" leads="in" disabled={busy} onPress={remove} />
        </Group>
      )}
      {pictures?.length === 0 ? form : <Disclosure title="Another NFT of yours">{form}</Disclosure>}
    </>
  );
}

function PictureForm({ busy, lookUp }: Pick<PicturesPageProps, "busy" | "lookUp">) {
  const [text, setText] = useState("");
  return (
    <Card>
      <Input {...CODE_INPUT} mono label="Collection and token" value={text} onChangeText={setText} placeholder="con_collection/token" />
      <Txt kind="note" tone="muted">Its picture must be stored on the chain: wallets do not load pictures from the web for others.</Txt>
      <Button title="Review" variant="secondary" loading={busy} disabled={!text.trim()} onPress={() => lookUp(text)} />
    </Card>
  );
}

function PictureTiles({ account, avatar, pictures, busy, pick }: Pick<PicturesPageProps, "account" | "avatar" | "busy" | "pick"> & { pictures: NftPicture[] }) {
  const styles = useStyles();
  const room = useWindowDimensions().width - 2 * GUTTER;
  const columns = Math.max(3, Math.floor(room / 130));
  const width = Math.floor((room - (columns - 1) * TILE_GAP) / columns);
  return (
    <View style={{ gap: 8 }}>
      <Txt kind="label" tone="muted">Your NFTs</Txt>
      <View style={styles.tiles}>
        {pictures.map((picture) => {
          const current = picture.avatar === avatar;
          return (
            <Pressable
              key={picture.avatar}
              accessibilityRole="button"
              accessibilityState={{ selected: current, disabled: current || busy }}
              disabled={current || busy}
              onPress={() => { lightTap(); pick(picture); }}
              style={({ pressed }) => [styles.tile, { width }, current && styles.current, pressed && styles.pressed]}
            >
              <AccountSeal address={account} image={picture.image} size={width - 18} />
              <Txt kind="label" center numberOfLines={2}>{picture.title}</Txt>
              {current && <Pill tone="muted">In use</Pill>}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function ReviewPage({ account, step, offer }: { account: string; step: Extract<NamesStep, { at: "review" }>; offer: NameOffer | null | undefined }) {
  const { change, estimate, chiRate } = step;
  const call = callOf(change);
  const picture = change.kind === "picture" ? change.picture : null;
  return (
    <>
      <Statement lead={<AccountSeal address={account} image={picture?.image} size={SEAL} />} title={change.name} note={textOf(change).title} />
      <Card title="Transaction summary">
        {isPaid(change) && offer && <PriceFacts offer={offer} term={change.term} />}
        {picture && <Fact label="Picture" value={picture.title} />}
        {picture && <Fact label="Token" value={picture.avatar.replace(/^xsc005:/, "")} mono />}
        <Fact label="Fee" value={formatFee(estimate.estimated, chiRate)} />
        <Fact label="Call" value={`${call.contract}.${call.function}`} mono />
      </Card>
    </>
  );
}

const useStyles = themed((colors) => ({
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: TILE_GAP },
  tile: {
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
    borderRadius: RADIUS,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.raised
  },
  current: { borderColor: colors.ink },
  pressed: { opacity: 0.7 }
}));
