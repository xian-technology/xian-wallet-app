import React, { useState } from "react";
import { useNavigation } from "@react-navigation/native";
import { AccountRow, accountKey, isAccountInUse } from "../../components/AccountSwitcher";
import { AppDialog, ConfirmDialog } from "../../components/AppDialog";
import { IconButton } from "../../components/Button";
import { Input } from "../../components/Input";
import { Group, Row } from "../../components/Row";
import { Screen } from "../../components/Screen";
import { Txt } from "../../components/Txt";
import { useTask } from "../../lib/use-task";
import { useWallet, type WalletAccount } from "../../lib/wallet-context";

export function AccountsScreen() {
  const { state, controller, refresh, updatePrefs, showToast } = useWallet();
  const navigation = useNavigation();
  const { busy, run } = useTask();
  const [renaming, setRenaming] = useState<WalletAccount | null>(null);
  const [removing, setRemoving] = useState<WalletAccount | null>(null);

  const change = (work: (wallet: NonNullable<typeof controller>) => Promise<void>, done: string) =>
    run(async () => {
      if (!controller) return;
      await work(controller);
      await refresh();
    }, done);

  const rename = async () => {
    const name = renaming?.name.trim();
    if (renaming && name && await change((wallet) => wallet.renameAccount(renaming.index, name), "Account renamed.")) {
      setRenaming(null);
    }
  };

  const remove = async () => {
    if (removing && await change((wallet) => wallet.removeAccount(removing.index), "Account removed.")) {
      setRemoving(null);
    }
  };

  const add = async () => {
    let made: { mnemonic?: string } = {};
    await change(async (wallet) => {
      made = await wallet.addAccount();
      if (made.mnemonic) await updatePrefs({ phraseUnsaved: true });
    }, "Account added.");
    if (!made.mnemonic) return;
    showToast("This wallet has a recovery phrase now. Save it.", "warning");
    navigation.navigate("RecoveryPhrase");
  };

  return (
    <Screen>
      <Group>
        {state.accounts.map((account, place) => (
          <AccountRow
            key={accountKey(account)}
            account={account}
            disabled={busy}
            selected={isAccountInUse(state, account)}
            onPress={() => {
              if (!isAccountInUse(state, account)) {
                void change((wallet) => wallet.switchAccount(account.index, account.publicKey), `Using ${account.name}.`);
              }
            }}
            // Its new address comes right after the old one. Name and removal belong to both.
            actions={state.accounts[place - 1]?.index !== account.index &&
              <>
                <IconButton icon="edit-2" label={`Rename ${account.name}`} onPress={() => setRenaming(account)} />
                {account.index !== 0 && <IconButton icon="trash-2" label={`Remove ${account.name}`} onPress={() => setRemoving(account)} />}
              </>
            }
          />
        ))}
      </Group>
      <Group>
        <Row title="Add account" icon="plus" disabled={busy} onPress={() => void add()} />
        <Row title="Open an account from a file" icon="file-text" leads="in" disabled={busy} onPress={() => navigation.navigate("OpenAccount")} />
      </Group>
      <Txt kind="note" tone="muted">A new account is free and ready at once. Your recovery phrase brings it back.</Txt>

      <AppDialog
        visible={renaming != null}
        title="Rename account"
        onRequestClose={() => setRenaming(null)}
        actions={[
          { title: "Cancel", variant: "secondary", onPress: () => setRenaming(null) },
          { title: "Save", loading: busy, disabled: !renaming?.name.trim(), onPress: () => void rename() }
        ]}
      >
        <Input
          label="Name"
          autoFocus
          maxLength={40}
          value={renaming?.name ?? ""}
          onChangeText={(name) => setRenaming((account) => account && { ...account, name })}
          onSubmitEditing={() => void rename()}
        />
      </AppDialog>
      <ConfirmDialog
        visible={removing != null}
        title={`Remove ${removing?.name ?? "account"}?`}
        message="Your recovery phrase can bring this account back. If it came from a file or you changed its keys, only that file and its password do."
        confirmTitle="Remove"
        loading={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={() => void remove()}
      />
    </Screen>
  );
}
