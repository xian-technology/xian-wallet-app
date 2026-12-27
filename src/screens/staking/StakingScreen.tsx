import React, { useEffect, useRef, useState } from "react";
import { usePreventRemove } from "@react-navigation/native";
import { STAKING_TEXT, type StakingOverview } from "@xian-tech/client";
import { Button } from "../../components/Button";
import { ReviewActions } from "../../components/ReviewActions";
import { Screen, Working } from "../../components/Screen";
import { NATIVE_TOKEN_CONTRACT } from "../../lib/native-fee";
import { useTransactionReview } from "../../lib/transaction-review";
import { useStaking } from "../../lib/use-staking";
import { useTask } from "../../lib/use-task";
import { useWallet } from "../../lib/wallet-context";
import type { RootStackScreenProps } from "../../navigation/types";
import { allow, enter, fundsOf, openReview, send, type StakingFlow } from "./actions";
import { stepBefore, titleOf, type StakingStep } from "./steps";
import { AllowPage, AmountPage, Overview, ReviewPage, Unknown, ValidatorList, ValidatorPage } from "./views";

/** The staking of the account in use: what it has, and the way in and out. */
export function StakingScreen({ navigation }: RootStackScreenProps<"Staking">) {
  const wallet = useWallet();
  const { state } = wallet;
  const staking = useStaking();
  const { busy, run } = useTask();
  const [step, setStep] = useState<StakingStep>({ at: "list" });
  const [sending, setSending] = useState<string | null>(null);
  const at = useRef(step);
  const go = (next: StakingStep) => {
    at.current = next;
    setStep(next);
  };
  const review = useTransactionReview(state, () => {
    go({ at: "list" });
    setSending(null);
  });

  usePreventRemove(step.at !== "list" || sending !== null, () => {
    if (sending === null) go(stepBefore(step));
  });
  const title = titleOf(step);
  useEffect(() => navigation.setOptions({ title }), [navigation, title]);

  if (sending !== null) return <Working label={sending} />;
  const flow: StakingFlow = {
    wallet,
    dashboardUrl: state.dashboardUrl,
    account: state.publicKey ?? "",
    balance: state.assetBalances[NATIVE_TOKEN_CONTRACT] ?? null,
    staking,
    review,
    run,
    at,
    go,
    setSending
  };
  const refresh = () => Promise.all([staking.reload().catch(() => undefined), wallet.refreshBalances()]);
  if (!staking.overview) {
    return (
      <Screen onRefresh={refresh}>
        <Unknown overview={staking.overview} error={staking.error} retry={() => void refresh()} />
      </Screen>
    );
  }
  return <Step flow={flow} overview={staking.overview} step={step} busy={busy} refresh={refresh} />;
}

interface StepProps {
  flow: StakingFlow;
  overview: StakingOverview;
  step: StakingStep;
  busy: boolean;
  refresh: () => Promise<unknown>;
}

function Step({ flow, overview, step, busy, refresh }: StepProps) {
  const { staking, go } = flow;
  const openValidator = (account: string) => go({ at: "validator", account, from: step });
  const list = (
    <Screen onRefresh={refresh} footer={<Button title="Stake XIAN" onPress={() => go({ at: "choose" })} />}>
      <Overview
        overview={overview}
        received={staking.received}
        error={staking.error}
        busy={busy}
        open={openValidator}
        fetch={(id) => void openReview(flow, { kind: "fetch", id })}
      />
    </Screen>
  );
  if (step.at === "list") return list;
  if (step.at === "choose") return <Screen key="choose"><ValidatorList validators={overview.validators} open={openValidator} /></Screen>;
  if (step.at === "review") {
    const actions = <ReviewActions title={STAKING_TEXT[step.action.kind].title} back="Cancel" review={flow.review} send={() => send(flow, step)} edit={() => go(step.from)} />;
    return <Screen key="review" footer={actions}><ReviewPage overview={overview} balance={flow.balance} step={step} /></Screen>;
  }
  const account = step.at === "allow" ? step.action.validator : step.account;
  const validator = overview.validators.find((entry) => entry.account === account);
  // It left the list meanwhile.
  if (!validator) return list;
  switch (step.at) {
    case "validator":
      return (
        <Screen key="validator" onRefresh={refresh}>
          <ValidatorPage
            overview={overview}
            validator={validator}
            busy={busy}
            openAmount={(kind) => go({ at: "amount", kind, account, from: step })}
            collect={() => void openReview(flow, { kind: "collect", validator: account })}
          />
        </Screen>
      );
    case "amount":
      return (
        <Screen key="amount">
          <AmountPage funds={fundsOf(flow)} overview={overview} validator={validator} kind={step.kind} busy={busy} enter={(typed) => void enter(flow, step, typed)} retry={() => void refresh()} />
        </Screen>
      );
    case "allow":
      return (
        <Screen
          key="allow"
          footer={
            <>
              <Button title="Allow this amount" variant="sign" loading={busy} onPress={() => void allow(flow, step)} />
              <Button title="Cancel" variant="ghost" onPress={() => go(step.from)} />
            </>
          }
        >
          <AllowPage funds={fundsOf(flow)} overview={overview} validator={validator} amount={step.action.amount} />
        </Screen>
      );
  }
}
