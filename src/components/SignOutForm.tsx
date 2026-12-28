"use client";

import { clearExceptionDrafts } from "@/lib/exception-drafts";
import { redesignApi } from "@/lib/redesign-api-client";

export default function SignOutForm({ signOutAction }: { signOutAction: () => Promise<void> }) {
  async function submit() {
    try {
      const instructor = await redesignApi.getCurrentInstructor();
      clearExceptionDrafts(instructor.id);
    } catch {
      // A failed lookup or unavailable storage must not prevent sign-out.
    }
    await signOutAction();
  }

  return (
    <form action={submit}>
      <button
        type="submit"
        className="rounded border border-gray-300 px-3 py-1 text-gray-700 hover:bg-gray-50"
      >
        Sign out
      </button>
    </form>
  );
}
