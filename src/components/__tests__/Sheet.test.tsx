import React from "react";
import { Platform } from "react-native";
import { act, cleanup, render, screen } from "@testing-library/react-native";
import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";

/** What iOS says when a sheet is off the screen, in the order the sheets were made. */
const mockLeft: Array<() => void> = [];
jest.mock("react-native/Libraries/Modal/Modal", () => {
  const { useState } = jest.requireActual<typeof React>("react");
  return {
    __esModule: true,
    default: ({ visible, onDismiss, children }: { visible: boolean; onDismiss: () => void; children: React.ReactNode }) => {
      const [place] = useState(() => mockLeft.push(onDismiss) - 1);
      mockLeft[place] = onDismiss;
      return visible ? children : null;
    }
  };
});

import { AppDialog } from "../AppDialog";
import { Sheet } from "../Sheet";
import { Txt } from "../Txt";

type Open = { page?: boolean; request?: boolean };

const Two = ({ page = false, request = false }: Open) => (
  <>
    <Sheet visible={page} title="Page"><Txt>page</Txt></Sheet>
    <Sheet visible={request} title="Request"><Txt>request</Txt></Sheet>
  </>
);

const shown = () => ["page", "request"].filter((text) => screen.queryByText(text) !== null);
const show = (open: Open) => screen.rerender(<Two {...open} />);
const left = (place: number) => act(async () => mockLeft[place]!());
const wait = (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });

const system = Platform.OS;
beforeEach(() => {
  jest.useFakeTimers();
  mockLeft.length = 0;
});
afterEach(async () => {
  await cleanup();
  await wait(1000);
  jest.useRealTimers();
  Platform.OS = system;
});

describe("two sheets on iOS", () => {
  beforeEach(() => { Platform.OS = "ios"; });

  it("take turns: the newest comes when the other one is off the screen, which returns after it", async () => {
    await render(<Two page />);
    expect(shown()).toEqual(["page"]);
    await show({ page: true, request: true });
    expect(shown()).toEqual([]);
    await left(0);
    expect(shown()).toEqual(["request"]);
    await show({ page: true });
    expect(shown()).toEqual([]);
    await left(1);
    expect(shown()).toEqual(["page"]);
  });

  it("wait for no answer that never comes", async () => {
    await render(<Two page />);
    await show({ request: true });
    expect(shown()).toEqual([]);
    await wait(1000);
    expect(shown()).toEqual(["request"]);
  });

  it("do not come back while they still leave", async () => {
    await render(<Two page />);
    await show({});
    await show({ page: true });
    expect(shown()).toEqual([]);
    await left(0);
    expect(shown()).toEqual(["page"]);
  });

  it("stay when an older one closes beneath them", async () => {
    await render(<Two page />);
    await show({ page: true, request: true });
    await left(0);
    await show({ request: true });
    expect(shown()).toEqual(["request"]);
  });

  it("give way only when they have left themselves, however late another one says so", async () => {
    await render(<Two page />);
    await show({});
    await show({ request: true });
    await wait(500);
    await left(0);
    expect(shown()).toEqual(["request"]);
    await show({ page: true });
    await left(0);
    await wait(600);
    expect(shown()).toEqual([]);
    await wait(400);
    expect(shown()).toEqual(["page"]);
  });

  it("let a page go away with its sheet open", async () => {
    await render(<><Two page /></>);
    await screen.rerender(<><Sheet key="other" visible title="Other"><Txt>request</Txt></Sheet></>);
    await wait(1000);
    expect(shown()).toEqual(["request"]);
  });
});

it("lie on top of each other on Android", async () => {
  Platform.OS = "android";
  await render(<Two page request />);
  expect(shown()).toEqual(["page", "request"]);
});

it.each(["ios", "android"] as const)("on %s an answer waits from the moment its question can be seen", async (os) => {
  Platform.OS = os;
  const question = (page: boolean) => (
    <>
      <Sheet visible={page} title="Page"><Txt>page</Txt></Sheet>
      <AppDialog visible title="Sign?" actions={[{ title: "Approve", onPress: () => undefined, askedFor: 7 }]} />
    </>
  );
  await render(<Two page />);
  await screen.rerender(<>{question(true)}</>);
  // Android stacks both sheets immediately. Only iOS waits for the page to leave.
  if (os === "ios") await wait(1000);
  const approve = () => screen.getByRole("button", { name: "Approve" });
  expect(approve()).toBeDisabled();
  await wait(500);
  expect(approve()).toBeEnabled();
});
