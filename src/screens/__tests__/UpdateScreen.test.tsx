import React from "react";
import { render } from "@testing-library/react-native";
import { expect, it } from "@jest/globals";
import { UpdateScreen } from "../UpdateScreen";

it("asks for the update and offers nothing that would replace the wallet", async () => {
  const screen = await render(<UpdateScreen />);
  expect(screen.getByText(/saved by a newer version of this app/)).toBeTruthy();
  expect(screen.queryAllByRole("button")).toEqual([]);
});
