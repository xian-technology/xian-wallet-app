import React from "react";
import { useNavigation } from "@react-navigation/native";
import { ACCOUNT_TEXT } from "@xian-tech/client";
import { useWallet } from "../lib/wallet-context";
import { NO_ADDRESS } from "./Address";
import { Empty } from "./Banner";
import { Button } from "./Button";

/** Why the account in use has no address here, and the one way on: wait, or add an account. */
export function MissingAddress({ text }: { text: string }) {
  const { checkNetwork } = useWallet();
  const navigation = useNavigation();
  return text === ACCOUNT_TEXT.none ? (
    <>
      <Empty icon="user" title={NO_ADDRESS}>{text}</Empty>
      <Button title="Go to your accounts" onPress={() => navigation.navigate("Accounts")} />
    </>
  ) : (
    <>
      <Empty icon="clock" title="Waiting for the network">{text}</Empty>
      <Button title="Try again" variant="secondary" onPress={() => void checkNetwork()} />
    </>
  );
}
