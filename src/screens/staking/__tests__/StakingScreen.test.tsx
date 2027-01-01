import React from "react";
import { act, configure, fireEvent, render, waitFor } from "@testing-library/react-native";
import { stakingCalls, type LeavingStake, type StakePosition, type StakingOverview, type StakingValidator } from "@xian-tech/client";

const mockUseWallet = jest.fn();
const mockMaterial = jest.fn();
const mockPreventRemove = jest.fn();
const mockSdk = { stakingOverview: jest.fn(), rewardsReceived: jest.fn() };

jest.mock("../../../lib/wallet-context", () => ({ useWallet: () => mockUseWallet() }));
jest.mock("../../../lib/wallet-controller", () => ({ loadUnlockedWalletMaterial: () => mockMaterial() }));
jest.mock("../../../lib/haptics", () => ({ lightTap: jest.fn(), successTap: jest.fn(), errorTap: jest.fn() }));
jest.mock("@react-navigation/native", () => ({ ...jest.requireActual("@react-navigation/native"), usePreventRemove: (...args: unknown[]) => mockPreventRemove(...args) }));
jest.mock("@xian-tech/client", () => ({
  ...jest.requireActual("@xian-tech/client"),
  stakingOverview: (...args: unknown[]) => mockSdk.stakingOverview(...args),
  rewardsReceived: (...args: unknown[]) => mockSdk.rewardsReceived(...args)
}));

import { StakingScreen } from "../StakingScreen";

// The first render loads every component, which takes a while on a busy computer.
configure({ asyncUtilTimeout: 5_000 });

const ACCOUNT = "ab".repeat(32);
const DAY = 86_400_000;
const FINAL = { submitted: true, admission: "accepted", finalized: true, txHash: "AA" };
const entry = (n: number, change: Partial<StakingValidator> = {}): StakingValidator =>
  ({ account: n.toString(16).padStart(64, "0"), name: null, fee: "7.25", total: "600000.5", state: "earning", penalty: false, open: true, ...change });
const berlin = entry(1, { name: "Berlin" });
const stake = (change: Partial<StakePosition> = {}): StakePosition => ({ validator: berlin, amount: "95.123456789", rewards: "0.25", rewardsTo: null, ...change });
const leaving = (change: Partial<LeavingStake> = {}): LeavingStake => ({ id: 7, validator: berlin, amount: "20.5", free: Date.now() + DAY, days: 14, own: false, ...change });

let chain: StakingOverview | null;
let balance: string | null;
const estimateChi = jest.fn();
const sendTransaction = jest.fn();
const getFeePolicy = jest.fn();
const showToast = jest.fn();
const refreshBalances = jest.fn(async () => undefined);
const sent = () => sendTransaction.mock.calls.map(([{ contract, function: name, kwargs }]) => ({ contract, function: name, kwargs }));
const said = () => showToast.mock.calls.map(([message]) => message);

function wallet(publicKey = ACCOUNT) {
  const state = { publicKey, rpcUrl: "http://node", activeNetworkId: "local", networkPresets: [], assetBalances: { currency: balance } };
  mockMaterial.mockImplementation(async () => ({ state, privateKey: "11".repeat(32) }));
  mockUseWallet.mockReturnValue({
    state, rpc: { accountReader: () => "reader", estimateChi, sendTransaction, getFeePolicy }, refreshBalances, showToast, notifyActivityChanged: jest.fn()
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  balance = "1000";
  chain = {
    terms: { days: 14, minimumOwn: "100000", minimumTotal: "500000", voted: true }, validators: [berlin, entry(2)], positions: [], leaving: [], own: null,
    totals: { staked: "0", rewards: "0", leaving: "0" }, approved: "0"
  };
  mockSdk.stakingOverview.mockImplementation(async () => chain && structuredClone(chain));
  mockSdk.rewardsReceived.mockResolvedValue("3.5");
  getFeePolicy.mockResolvedValue({ txFeeMode: "paid_metered", chiRate: 500n, maxTxChi: 200_000 });
  estimateChi.mockResolvedValue({ estimated: 3_000, supply: 3_002 });
  sendTransaction.mockImplementation(async ({ function: name, kwargs }) => {
    if (name === "approve") chain!.approved = kwargs.amount.__fixed__;
    if (name === "delegate") Object.assign(chain!, { approved: "0", positions: [stake({ amount: kwargs.amount.__fixed__, rewards: "0" })], totals: { staked: kwargs.amount.__fixed__, rewards: "0", leaving: "0" } });
    if (name === "undelegate") Object.assign(chain!, { positions: [], leaving: [leaving({ amount: kwargs.amount.__fixed__ })], totals: { staked: "0", rewards: "0", leaving: kwargs.amount.__fixed__ } });
    if (name === "claim_unbond") Object.assign(chain!, { leaving: [] });
    return FINAL;
  });
  wallet();
});

const open = () => render(<StakingScreen navigation={{ setOptions: jest.fn() } as never} route={{} as never} />);
type Shown = Awaited<ReturnType<typeof open>>;
const press = async (screen: Shown, label: string) => fireEvent.press(await screen.findByLabelText(label));
const pressText = async (screen: Shown, text: string | RegExp) => fireEvent.press(await screen.findByText(text));
const goBack = () => act(async () => mockPreventRemove.mock.calls.at(-1)![1]());
const enter = async (screen: Shown, amount: string) => {
  await fireEvent.changeText(await screen.findByLabelText("Amount in XIAN"), amount);
  await press(screen, "Next");
};
const withStake = (change: Partial<StakePosition> = {}) => { chain!.positions = [stake(change)]; chain!.totals = { staked: "95.123456789", rewards: "0.25", leaving: "0" }; };

it("stakes in two steps, with the facts before the first one", async () => {
  const screen = await open();
  expect(await screen.findByText("Nothing staked yet")).toBeTruthy();
  await press(screen, "Stake XIAN");
  expect(screen.getByText(/compare the address/)).toBeTruthy();
  expect(screen.getByText("Keeps 7.25 % · 600,000 XIAN staked · 000000...0001")).toBeTruthy();
  await pressText(screen, "Berlin");
  await pressText(screen, "Stake here");
  expect(screen.getByText(/up to 971 XIAN\. 20 XIAN stay in your wallet/)).toBeTruthy();
  await enter(screen, "12.5");

  expect(await screen.findByText("12.5 XIAN")).toBeTruthy();
  expect(screen.getByText(/takes 14 days/)).toBeTruthy();
  expect(screen.getByText(/the same part of yours/)).toBeTruthy();
  expect(screen.getByText(/nobody can promise/)).toBeTruthy();
  expect(screen.getByText("at least 20 XIAN")).toBeTruthy();
  expect(sendTransaction).not.toHaveBeenCalled();
  await press(screen, "Allow this amount");

  expect(await screen.findByText(/Step 2 of 2/)).toBeTruthy();
  expect(screen.getByText("6 XIAN (3,000 chi)")).toBeTruthy();
  await press(screen, "Stake");
  expect(await screen.findByText("12.5 XIAN · Rewards 0")).toBeTruthy();
  expect(sent()).toEqual([stakingCalls.approve("12.5"), stakingCalls.stake(berlin.account, "12.5")]);
  await waitFor(() => expect(said()).toContain("Staked."));
});

it("shows what a stake is worth, what waits and what was received", async () => {
  withStake();
  chain!.leaving = [leaving({ free: Date.now() - 1 }), leaving({ id: 8, amount: "1.5" })];
  chain!.totals.leaving = "22";
  const screen = await open();
  expect(await screen.findByText("Ready to move to your wallet")).toBeTruthy();
  for (const text of ["95.12345678 XIAN", "0.25 XIAN", "22 XIAN", "95.12345678 XIAN · Rewards 0.25", "20.5 XIAN", "1.5 XIAN"]) expect(screen.getByText(text)).toBeTruthy();
  expect(await screen.findByText("3.5 XIAN")).toBeTruthy();
  expect(screen.getByText(/^Free on .* From Berlin$/)).toBeTruthy();
});

it("says that rewards so far are unknown, and never 0", async () => {
  withStake();
  mockSdk.rewardsReceived.mockResolvedValue(null);
  const screen = await open();
  expect(await screen.findByText("unknown")).toBeTruthy();
  expect(screen.getByText(/keeps no history/)).toBeTruthy();
});

it("takes everything out", async () => {
  withStake();
  const screen = await open();
  await pressText(screen, "Berlin");
  await pressText(screen, "Take out");
  await press(screen, "Take out everything");
  expect(await screen.findByText(/free in 14 days/)).toBeTruthy();
  expect(screen.getByText("at least 0.25 XIAN")).toBeTruthy();
  await press(screen, "Take out");
  expect(await screen.findByText(/^Free on .* From Berlin$/)).toBeTruthy();
  expect(sent()).toEqual([stakingCalls.takeOut(berlin.account, "95.123456789")]);
});

it("moves what is free to the wallet", async () => {
  chain!.leaving = [leaving({ free: Date.now() - 1, amount: "95.123456789" })];
  const screen = await open();
  await pressText(screen, "Move to wallet");
  expect(await screen.findByText("You move to your wallet")).toBeTruthy();
  await press(screen, "Move to wallet");
  expect(await screen.findByText("Nothing staked yet")).toBeTruthy();
  expect(sent()).toEqual([stakingCalls.fetch(7)]);
  await waitFor(() => expect(said()).toContain("It is in your wallet."));
});

it("collects rewards and says when the fee is higher", async () => {
  withStake();
  const screen = await open();
  await pressText(screen, "Berlin");
  await pressText(screen, "Collect rewards");
  expect(await screen.findByText(/fee is higher than the rewards/)).toBeTruthy();
  await press(screen, "Collect rewards");
  await waitFor(() => expect(sent()).toEqual([stakingCalls.collect(berlin.account)]));
});

it("explains an amount that is not possible", async () => {
  const screen = await open();
  await press(screen, "Stake XIAN");
  await pressText(screen, "Berlin");
  await pressText(screen, "Stake here");
  await enter(screen, "971.5");
  await waitFor(() => expect(said().at(-1)).toContain("at most 971 XIAN"));
  await press(screen, "Use the most");
  expect(screen.getByLabelText("Amount in XIAN").props.value).toBe("971");
  // The key for decimals is a comma on many phones.
  await fireEvent.changeText(screen.getByLabelText("Amount in XIAN"), "971,");
  expect(screen.getByLabelText("Amount in XIAN").props.value).toBe("971.");
  expect(estimateChi).not.toHaveBeenCalled();
});

it("says when collecting takes the XIAN that has to stay for taking out", async () => {
  balance = "21";
  wallet();
  withStake();
  const screen = await open();
  await pressText(screen, "Berlin");
  await pressText(screen, "Collect rewards");
  expect(await screen.findByText(/less than 20 XIAN are left in your wallet/)).toBeTruthy();
});

it("offers no amount while the balance or the fee is unknown, or nothing is left", async () => {
  balance = null;
  wallet();
  const screen = await open();
  await press(screen, "Stake XIAN");
  await pressText(screen, "Berlin");
  await pressText(screen, "Stake here");
  expect(await screen.findByText(/unknown at the moment/)).toBeTruthy();
  expect(screen.queryByLabelText("Next")).toBeNull();
  balance = "25";
  wallet();
  await press(screen, "Try again");
  expect(await screen.findByText(/nothing left to stake/)).toBeTruthy();
});

it("does not pay for a permission twice when its answer was lost", async () => {
  sendTransaction.mockImplementationOnce(async () => ({ submitted: true, admission: "unknown", finalized: false, txHash: "BB" }));
  const screen = await open();
  await press(screen, "Stake XIAN");
  await pressText(screen, "Berlin");
  await pressText(screen, "Stake here");
  await enter(screen, "5");
  await press(screen, "Allow this amount");
  await waitFor(() => expect(sent()).toHaveLength(1));
  // It arrives after the page has looked.
  expect(await screen.findByLabelText("Allow this amount")).toBeTruthy();
  chain!.approved = "5";
  await press(screen, "Allow this amount");
  expect(await screen.findByText(/Step 2 of 2/)).toBeTruthy();
  expect(sent()).toHaveLength(1);
});

it("stops before a permission when the stake cannot be read", async () => {
  const screen = await open();
  await press(screen, "Stake XIAN");
  await pressText(screen, "Berlin");
  await pressText(screen, "Stake here");
  await enter(screen, "5");
  mockSdk.stakingOverview.mockRejectedValue(new Error("offline"));
  await press(screen, "Allow this amount");
  await waitFor(() => expect(said().at(-1)).toContain("offline"));
  expect(sendTransaction).not.toHaveBeenCalled();
});

it("never returns to a review whose transaction may have arrived", async () => {
  withStake();
  sendTransaction.mockImplementation(async () => { chain!.positions = []; return { submitted: true, admission: "unknown", finalized: false, txHash: "BB" }; });
  const screen = await open();
  await pressText(screen, "Berlin");
  await pressText(screen, "Take out");
  await press(screen, "Take out everything");
  await press(screen, "Take out");
  expect(await screen.findByText("Nothing staked yet")).toBeTruthy();
  expect(sent()).toHaveLength(1);
});

it("turns a refusal into what to do, and shows the new state", async () => {
  withStake();
  const screen = await open();
  await pressText(screen, "Berlin");
  await pressText(screen, "Take out");
  estimateChi.mockRejectedValueOnce(new Error("This transaction would fail: Validator penalty pending."));
  chain!.positions = [stake({ validator: { ...berlin, penalty: true } })];
  await enter(screen, "5");
  await waitFor(() => expect(said().at(-1)).toContain("being decided"));
  expect(mockSdk.stakingOverview).toHaveBeenCalledTimes(2);

  chain!.positions = [stake()];
  await enter(screen, "5");
  sendTransaction.mockImplementation(async () => ({ ...FINAL, executionFailed: true, message: "AssertionError('Validator penalty pending.')" }));
  await press(screen, "Take out");
  await waitFor(() => expect(JSON.stringify(showToast.mock.calls.at(-1))).toContain("being decided"));
});

it("keeps the special states apart", async () => {
  const left = entry(3, { name: "Gone", state: "left", open: false });
  chain!.validators = [berlin, entry(4, { name: "Shut", state: "jailed" }), left];
  chain!.positions = [stake({ validator: left, rewardsTo: "cd".repeat(32) })];
  chain!.own = { validator: entry(5, { account: ACCOUNT, total: "700000" }), amount: "500000", bonus: "400000", bonusUntil: Date.now() + DAY };
  chain!.leaving = [leaving({ free: null }), leaving({ id: 8, amount: "0" }), leaving({ id: 9, own: true })];
  const screen = await open();
  expect(await screen.findByText("Your own validator")).toBeTruthy();
  expect(screen.getByText("500,000 XIAN")).toBeTruthy();
  expect(screen.getByText(/400,000 XIAN until/)).toBeTruthy();
  expect(screen.getByText(/date comes with the next block/)).toBeTruthy();
  expect(screen.getByText(/Penalties took all of it/)).toBeTruthy();
  expect(screen.getByText(/From your own stake/)).toBeTruthy();
  await pressText(screen, "Gone");
  expect(screen.getByText(/has stopped, so stake there earns nothing/)).toBeTruthy();
  expect(screen.getByText("cd".repeat(32))).toBeTruthy();
  expect(screen.queryByText("Stake more")).toBeNull();
  await goBack();
  await press(screen, "Stake XIAN");
  expect(screen.getByText("Shut out")).toBeTruthy();
  // It takes no stake: pressing it leads nowhere.
  await pressText(screen, "Gone");
  expect(screen.getByText(/compare the address/)).toBeTruthy();
});

it("shows long lists in parts", async () => {
  chain!.validators = Array.from({ length: 30 }, (_, n) => entry(n + 1, { name: `Node ${n + 1}` }));
  const screen = await open();
  await press(screen, "Stake XIAN");
  expect(screen.queryByText("Node 26")).toBeNull();
  await pressText(screen, "Show more");
  expect(screen.getByText("Node 30")).toBeTruthy();
});

it("tells a network without staking from a node that is away", async () => {
  chain = null;
  const none = await open();
  expect(await none.findByText("No staking here")).toBeTruthy();
  expect(none.queryByLabelText("Stake XIAN")).toBeNull();
  await none.unmount();
  mockSdk.stakingOverview.mockRejectedValueOnce(new Error("offline"));
  const away = await open();
  expect(await away.findByText(/its amounts are unknown\. offline/)).toBeTruthy();
  await press(away, "Try again");
  expect(await away.findByText("No staking here")).toBeTruthy();
});

it("goes back one step at a time and stays while something is on its way", async () => {
  const screen = await open();
  await press(screen, "Stake XIAN");
  await pressText(screen, "Berlin");
  await pressText(screen, "Stake here");
  await enter(screen, "5");
  await screen.findByLabelText("Allow this amount");
  await goBack();
  expect(screen.getByLabelText("Next")).toBeTruthy();
  await goBack();
  expect(screen.getByText("Stake here")).toBeTruthy();
  await goBack();
  expect(screen.getByText(/compare the address/)).toBeTruthy();
  await goBack();
  expect(screen.getByText("Nothing staked yet")).toBeTruthy();
  expect(mockPreventRemove.mock.calls.at(-1)![0]).toBe(false);
});

/** A page on step 1 of staking 5 XIAN with Berlin. */
async function openAllow() {
  const screen = await open();
  await press(screen, "Stake XIAN");
  await pressText(screen, "Berlin");
  await pressText(screen, "Stake here");
  await enter(screen, "5");
  await screen.findByLabelText("Allow this amount");
  return screen;
}

/** Makes the next call of `mock` wait. */
function hold(mock: jest.Mock) {
  let release = () => {};
  mock.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve(structuredClone(chain)); }));
  return { release: () => act(async () => release()) };
}

it("sends no permission when the user went back meanwhile", async () => {
  const screen = await openAllow();
  const reading = hold(mockSdk.stakingOverview);
  await press(screen, "Allow this amount");
  await goBack();
  await reading.release();
  expect(screen.getByLabelText("Next")).toBeTruthy();
  expect(sendTransaction).not.toHaveBeenCalled();
});

it("drops a staking allowance when the account changes during estimation", async () => {
  const screen = await openAllow();
  let finish!: () => void;
  estimateChi.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ estimated: 3_000, supply: 3_002 });
  }));
  await press(screen, "Allow this amount");
  expect(estimateChi).toHaveBeenCalledWith({ sender: ACCOUNT, ...stakingCalls.approve("5") });
  wallet("cd".repeat(32));
  await screen.rerender(<StakingScreen navigation={{ setOptions: jest.fn() } as never} route={{} as never} />);
  await act(async () => finish());
  expect(sendTransaction).not.toHaveBeenCalled();
  expect(await screen.findByText("Nothing staked yet")).toBeTruthy();
});

it("opens no review for somebody who went elsewhere", async () => {
  withStake();
  const screen = await open();
  await pressText(screen, "Berlin");
  let estimated = () => {};
  estimateChi.mockImplementationOnce(() => new Promise((resolve) => { estimated = () => resolve({ estimated: 3_000, supply: 3_002 }); }));
  await pressText(screen, "Collect rewards");
  await goBack();
  await act(async () => estimated());
  expect(screen.queryByText("You collect")).toBeNull();
  expect(screen.getByText("Your stake")).toBeTruthy();
});

it("refuses a step whose fee the balance does not cover", async () => {
  balance = "5";
  wallet();
  withStake();
  const screen = await open();
  await pressText(screen, "Berlin");
  await pressText(screen, "Collect rewards");
  await waitFor(() => expect(said().at(-1)).toContain("does not cover the network fee of 6.004 XIAN"));
  expect(screen.queryByText("You collect")).toBeNull();
});

it("shows an error it does not know as it is", async () => {
  withStake();
  const screen = await open();
  await pressText(screen, "Berlin");
  estimateChi.mockRejectedValueOnce(new Error("The node does not answer."));
  await pressText(screen, "Collect rewards");
  await waitFor(() => expect(said().at(-1)).toContain("The node does not answer."));
});
