import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState, type ReactNode } from "react";
import { afterEach, expect, it } from "vitest";
import { Popover } from "./Popover";

afterEach(cleanup);

function Page({ children, keepWith }: { children: ReactNode; keepWith?: string }) {
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button">Before</button>
      <button ref={opener} type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Open</button>
      <button type="button">After</button>
      {open && (
        <Popover anchor={opener} label="Choices" keepWith={keepWith} close={(refocus) => {
          setOpen(false);
          if (refocus) opener.current?.focus();
        }}>{children}</Popover>
      )}
    </>
  );
}

const choices = (
  <>
    <button type="button">First</button>
    <label><input type="radio" name="pick" defaultChecked /> One</label>
    <label><input type="radio" name="pick" /> Two</label>
    <label><input type="radio" name="pick" /> Three</label>
    <button type="button">Last</button>
  </>
);

it("takes the focus when it opens, and gives it back to its button on Esc", async () => {
  const user = userEvent.setup();
  render(<Page>{choices}</Page>);
  await user.click(screen.getByRole("button", { name: "Open" }));
  expect(screen.getByRole("dialog", { name: "Choices" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Open" })).toHaveFocus();
});

it("leaves out what is in a closed section, and stops at the line that opens it", async () => {
  const user = userEvent.setup();
  render(<Page><button type="button">First</button><details><summary>More</summary><button type="button">Inside</button></details></Page>);
  await user.click(screen.getByRole("button", { name: "Open" }));
  screen.getByText("More").focus();
  fireEvent.keyDown(screen.getByText("More"), { key: "Tab" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Open" }));
  screen.getByRole("group").setAttribute("open", "");
  screen.getByText("More").focus();
  fireEvent.keyDown(screen.getByText("More"), { key: "Tab" });
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

it("goes on from its button after its last stop, counting a group of radio buttons once", async () => {
  const user = userEvent.setup();
  render(<Page>{choices}</Page>);
  await user.click(screen.getByRole("button", { name: "Open" }));
  await user.tab();
  expect(screen.getByRole("button", { name: "First" })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("radio", { name: "One" })).toHaveFocus();
  // Two in the group is not a stop of its own: Tab from it goes to Last, still inside.
  screen.getByRole("radio", { name: "Two" }).focus();
  await user.tab();
  expect(screen.getByRole("button", { name: "Last" })).toHaveFocus();
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  await user.tab();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
});

it("goes back to its button with Shift+Tab from its start, and closes on a click outside", async () => {
  const user = userEvent.setup();
  render(<Page>{choices}</Page>);
  await user.click(screen.getByRole("button", { name: "Open" }));
  await user.tab();
  await user.tab({ shift: true });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Open" })).toHaveFocus();

  await user.click(screen.getByRole("button", { name: "Open" }));
  fireEvent.pointerDown(screen.getByRole("button", { name: "Before" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("treats a group of radio buttons at either end as one stop, as a list of rounds is", async () => {
  const user = userEvent.setup();
  render(<Page>
    <label><input type="radio" name="round" /> Round 1</label>
    <label><input type="radio" name="round" defaultChecked /> Round 2</label>
    <label><input type="radio" name="round" /> Round 3</label>
  </Page>);
  await user.click(screen.getByRole("button", { name: "Open" }));
  screen.getByRole("radio", { name: "Round 2" }).focus();
  await user.tab({ shift: true });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Open" })).toHaveFocus();

  await user.click(screen.getByRole("button", { name: "Open" }));
  screen.getByRole("radio", { name: "Round 2" }).focus();
  await user.tab();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
});

it("stays open for a click or Esc in what belongs with it", async () => {
  const user = userEvent.setup();
  render(<><Page keepWith=".card">{choices}</Page><div className="card" tabIndex={-1}>Card</div></>);
  await user.click(screen.getByRole("button", { name: "Open" }));
  fireEvent.pointerDown(screen.getByText("Card"));
  screen.getByText("Card").focus();
  await user.keyboard("{Escape}");
  expect(screen.getByRole("dialog", { name: "Choices" })).toBeInTheDocument();
});
