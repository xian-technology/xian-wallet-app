import React, { useState } from "react";
import { Pressable, useWindowDimensions } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { useTask } from "../lib/use-task";
import { useWallet, type WalletAccount, type WalletState } from "../lib/wallet-context";
import { useColors } from "../theme";
import { NO_ADDRESS, shortAddress } from "./Address";
import { Icon } from "./Icon";
import { Group, Row, type RowProps } from "./Row";
import { AccountSeal } from "./Seal";
import { Sheet } from "./Sheet";
import { Txt } from "./Txt";

export function AccountRow({ account, image, ...row }: { account: WalletAccount; image?: string | null } & Pick<RowProps, "onPress" | "actions" | "disabled" | "selected">) {
  return (
    <Row
      {...row}
      title={account.name}
      note={account.publicKey ? shortAddress(account.publicKey) : NO_ADDRESS}
      noteMono={account.publicKey !== undefined}
      lead={<AccountSeal address={account.publicKey ?? ""} image={image} />}
    />
  );
}

export const accountKey = ({ index, publicKey }: WalletAccount) => `${index}:${publicKey}`;
/** The name alone doesn't say it: an account may be listed with two addresses. */
export const isAccountInUse = ({ activeAccountIndex: index, publicKey }: WalletState, account: WalletAccount) =>
  accountKey(account) === accountKey({ index, publicKey, name: "" });

/** Whose wallet this is, and the way to the other accounts. */
export function AccountSwitcher() {
  const { state, accountProfile, controller, refresh } = useWallet();
  const navigation = useNavigation();
  const colors = useColors();
  const { width } = useWindowDimensions();
  const { busy, run } = useTask();
  const [open, setOpen] = useState(false);
  const active = state.accounts.find((account) => isAccountInUse(state, account));
  if (!active) return null;

  const change = (account: WalletAccount) =>
    run(async () => {
      if (!isAccountInUse(state, account)) {
        await controller?.switchAccount(account.index, account.publicKey);
        await refresh();
      }
      setOpen(false);
    });

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${active.name}. Change account`}
        onPress={() => setOpen(true)}
        hitSlop={8}
        style={{ flexDirection: "row", alignItems: "center", gap: 9 }}
      >
        <AccountSeal address={active.publicKey ?? ""} image={accountProfile?.image} size={30} />
        <Txt kind="title" numberOfLines={1} style={{ maxWidth: width * 0.39 }}>{active.name}</Txt>
        <Icon name="chevron-down" size={16} color={colors.muted} />
      </Pressable>
      <Sheet visible={open} title="Accounts" onClose={() => setOpen(false)}>
        <Group>
          {state.accounts.map((account) => (
            <AccountRow
              key={accountKey(account)}
              account={account}
              image={accountProfile && account.publicKey === accountProfile.account ? accountProfile.image : null}
              selected={isAccountInUse(state, account)}
              disabled={busy}
              onPress={() => void change(account)}
            />
          ))}
        </Group>
        <Group>
          <Row
            title="Manage accounts"
            icon="users"
            leads="in"
            onPress={() => {
              setOpen(false);
              navigation.navigate("Accounts");
            }}
          />
        </Group>
      </Sheet>
    </>
  );
}
