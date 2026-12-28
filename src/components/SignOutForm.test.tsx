// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { setMockBackend } from "@/lib/redesign-api-client";
import SignOutForm from "@/components/SignOutForm";

const user = { id: "instructor-1", email: "teacher@example.test", name: "Teacher" };
const signOut = vi.fn(async () => {});

afterEach(() => {
  sessionStorage.clear();
  setMockBackend(null);
});

it("clears only the signing-out instructor's exception drafts across Terms", async () => {
  setMockBackend({ getCurrentInstructor: async () => user });
  sessionStorage.setItem("calendar-exception:instructor-1:first", "draft");
  sessionStorage.setItem("calendar-exception:instructor-1:second", "draft");
  sessionStorage.setItem("calendar-exception:instructor-10:first", "other");
  sessionStorage.setItem("other", "keep");
  render(<SignOutForm signOutAction={signOut} />);
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(signOut).toHaveBeenCalled());
  expect(sessionStorage.getItem("calendar-exception:instructor-1:first")).toBeNull();
  expect(sessionStorage.getItem("calendar-exception:instructor-1:second")).toBeNull();
  expect(sessionStorage.getItem("calendar-exception:instructor-10:first")).toBe("other");
  expect(sessionStorage.getItem("other")).toBe("keep");
});
