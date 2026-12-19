// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import TopicEditor from "./TopicEditor";

describe("TopicEditor", () => {
  it("shows code after title and saves topic edits and prerequisites", async () => {
    const onSaveTopic = vi
      .fn()
      .mockResolvedValue({
        saveError: null,
        reloadError: null,
        savedVersionId: "tv-2",
      });

    render(
      <TopicEditor
        topicId="topic-1"
        entries={[
          {
            topic: {
              id: "topic-1",
              courseId: "course-1",
              stableCode: "SQL1",
              currentVersionId: "tv-1",
              archivedAt: null,
            },
            currentVersion: {
              id: "tv-1",
              topicId: "topic-1",
              revision: 1,
              title: "Selecting",
              category: "SQL",
              description: null,
              changeSummary: null,
              publishedAt: null,
            },
            prerequisiteTopicIds: [],
          },
          {
            topic: {
              id: "topic-2",
              courseId: "course-1",
              stableCode: "PROB1",
              currentVersionId: "tv-2",
              archivedAt: null,
            },
            currentVersion: {
              id: "tv-2",
              topicId: "topic-2",
              revision: 1,
              title: "Sample spaces",
              category: "Probability",
              description: null,
              changeSummary: null,
              publishedAt: null,
            },
            prerequisiteTopicIds: [],
          },
        ]}
        topicTitleById={
          new Map([
            ["topic-1", "Selecting"],
            ["topic-2", "Sample spaces"],
          ])
        }
        onSaveTopic={onSaveTopic}
        onReloadTopic={vi.fn().mockResolvedValue(null)}
      />,
    );

    expect(screen.getAllByText("Selecting").length).toBeGreaterThan(0);
    expect(screen.getAllByText("SQL1").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Topic title"), {
      target: { value: "Selecting rows" },
    });
    fireEvent.change(screen.getByLabelText("Topic code"), {
      target: { value: "topic-selecting-rows" },
    });
    const search = screen.getByRole("searchbox", { name: "Search prerequisites" });
    expect(screen.queryByRole("button", { name: /Sample spaces/ })).toBeNull();
    fireEvent.change(search, { target: { value: "SQL1" } });
    expect(screen.queryByRole("button", { name: /Selecting/ })).toBeNull();
    expect(screen.getByText("No matching Topics.")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search prerequisites" }), {
      target: { value: "sample" },
    });
    const result = screen.getByRole("button", { name: /Sample spaces/ });
    expect(result).toHaveTextContent("PROB1 · Probability");
    expect(screen.getByText("1 matching Topic.")).toHaveAttribute("aria-live", "polite");
    fireEvent.click(result);
    const remove = screen.getByRole("button", { name: "Remove Sample spaces" });
    expect(remove).toHaveClass("min-h-8", "min-w-8");
    fireEvent.click(remove);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search prerequisites" }), {
      target: { value: "sample" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Sample spaces/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save topic" }));

    await waitFor(() => {
      expect(onSaveTopic).toHaveBeenCalledWith("topic-1", {
        stableCode: "topic-selecting-rows",
        title: "Selecting rows",
        category: "SQL",
        description: "",
        changeSummary: "",
        prerequisiteTopicIds: ["topic-2"],
      });
    });
  });

  it("lets Tab accept the suggested topic code without trapping focus", () => {
    const onSaveTopic = vi
      .fn()
      .mockResolvedValue({
        saveError: null,
        reloadError: null,
        savedVersionId: "tv-2",
      });

    render(
      <TopicEditor
        topicId="topic-1"
        entries={[
          {
            topic: {
              id: "topic-1",
              courseId: "course-1",
              stableCode: "SQL1",
              currentVersionId: "tv-1",
              archivedAt: null,
            },
            currentVersion: {
              id: "tv-1",
              topicId: "topic-1",
              revision: 1,
              title: "Selecting",
              category: "SQL",
              description: null,
              changeSummary: null,
              publishedAt: null,
            },
            prerequisiteTopicIds: [],
          },
        ]}
        topicTitleById={new Map([["topic-1", "Selecting"]])}
        onSaveTopic={onSaveTopic}
        onReloadTopic={vi.fn().mockResolvedValue(null)}
      />,
    );

    fireEvent.change(screen.getByLabelText("Topic title"), {
      target: { value: "Window functions" },
    });
    const codeInput = screen.getByLabelText("Topic code");
    fireEvent.change(codeInput, { target: { value: "" } });
    fireEvent.keyDown(codeInput, { key: "Tab" });

    expect(codeInput).toHaveValue("topic-window-functions");
  });
});

describe("Topic detail edits", () => {
  const buckets = [
    {
      key: "unassigned",
      label: "Unassigned Topics",
      learningModuleId: null,
      isUnassigned: true,
      topics: [
        {
          topic: {
            id: "t1",
            courseId: "c1",
            learningModuleId: null,
            stableCode: "T1",
            currentVersionId: "v1",
            archivedAt: null,
          },
          currentVersion: {
            id: "v1",
            topicId: "t1",
            revision: 3,
            title: "Topic",
            category: "Concept",
            description: "Original description",
            changeSummary: "Previous change",
            publishedAt: "2026-01-01T00:00:00Z",
          },
          prerequisiteTopicIds: [],
        },
      ],
    },
  ];

  function topicEntries({
    stableCode = "T1",
    prerequisiteTopicIds = [],
    versionId = "v1",
    changeSummary = "Previous change",
    title = "Topic",
  }: {
    stableCode?: string;
    prerequisiteTopicIds?: string[];
    versionId?: string;
    changeSummary?: string;
    title?: string;
  } = {}) {
    return [
      {
        topic: {
          ...buckets[0]!.topics[0]!.topic,
          stableCode,
          currentVersionId: versionId,
        },
        currentVersion: {
          ...buckets[0]!.topics[0]!.currentVersion,
          id: versionId,
          changeSummary,
          title,
        },
        prerequisiteTopicIds,
      },
      {
        topic: {
          id: "t2",
          courseId: "c1",
          learningModuleId: null,
          stableCode: "T2",
          currentVersionId: "v2",
          archivedAt: null,
        },
        currentVersion: {
          id: "v2",
          topicId: "t2",
          revision: 1,
          title: "Prerequisite topic",
          category: "Concept",
          description: null,
          changeSummary: null,
          publishedAt: null,
        },
        prerequisiteTopicIds: [],
      },
    ];
  }

  function watchConflictBanner() {
    const seen = { mounted: 0, focused: 0 };
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        record.addedNodes.forEach((node) => {
          if (
            node instanceof HTMLElement &&
            (node.id === "topic-save-conflict" ||
              node.querySelector("#topic-save-conflict"))
          ) {
            seen.mounted++;
          }
        });
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const originalFocus = HTMLElement.prototype.focus;
    const spy = vi
      .spyOn(HTMLElement.prototype, "focus")
      .mockImplementation(function (this: HTMLElement, ...args) {
        if (
          this.id === "topic-save-conflict" ||
          this.id === "topic-save-conflict-heading"
        ) {
          seen.focused++;
        }
        return originalFocus.apply(this, args);
      });
    return {
      seen,
      stop() {
        // Flush pending mutation records before disconnecting.
        for (const record of observer.takeRecords()) {
          record.addedNodes.forEach((node) => {
            if (
              node instanceof HTMLElement &&
              (node.id === "topic-save-conflict" ||
                node.querySelector("#topic-save-conflict"))
            ) {
              seen.mounted++;
            }
          });
        }
        observer.disconnect();
        spy.mockRestore();
      },
    };
  }

  it("never mounts or focuses a conflict banner during a normal load", async () => {
    const watcher = watchConflictBanner();
    render(
      <TopicEditor
        topicId="t1"
        entries={topicEntries()}
        topicTitleById={new Map([["t2", "Prerequisite topic"]])}
        onSaveTopic={vi.fn()}
        onReloadTopic={vi.fn().mockResolvedValue(null)}
      />,
    );
    await Promise.resolve();
    watcher.stop();

    expect(watcher.seen).toEqual({ mounted: 0, focused: 0 });
    expect(
      screen.queryByRole("region", { name: /saved topic.*editing/i }),
    ).not.toBeInTheDocument();
  });

  it("shows version details, cancels edits locally, and saves description and summary", async () => {
    const onSaveTopic = vi
      .fn()
      .mockResolvedValue({
        saveError: null,
        reloadError: null,
        savedVersionId: "v2",
      });
    render(
      <TopicEditor
        topicId="t1"
        entries={buckets[0]!.topics}
        topicTitleById={new Map()}
        onSaveTopic={onSaveTopic}
        onReloadTopic={vi.fn().mockResolvedValue(null)}
      />,
    );
    expect(screen.getByText(/Revision 3 · Published/)).toBeInTheDocument();
    expect(
      screen.getByText("Last change: Previous change"),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Topic description"), {
      target: { value: "Discard me" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel edits" }));
    expect(screen.getByLabelText("Topic description")).toHaveValue(
      "Original description",
    );
    expect(onSaveTopic).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Topic description"), {
      target: { value: "New description" },
    });
    fireEvent.change(screen.getByLabelText("Topic change summary"), {
      target: { value: "Explain the topic" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save topic" }));
    await waitFor(() =>
      expect(onSaveTopic).toHaveBeenCalledWith("t1", {
        stableCode: "T1",
        title: "Topic",
        category: "Concept",
        description: "New description",
        changeSummary: "Explain the topic",
        prerequisiteTopicIds: [],
      }),
    );
  });

  it("retains description edits when saving fails", async () => {
    render(
      <TopicEditor
        topicId="t1"
        entries={buckets[0]!.topics}
        topicTitleById={new Map()}
        onSaveTopic={vi.fn().mockResolvedValue({
          saveError: "Version conflict",
          reloadError: null,
          savedVersionId: null,
        })}
        onReloadTopic={vi.fn().mockResolvedValue(null)}
      />,
    );
    fireEvent.change(screen.getByLabelText("Topic description"), {
      target: { value: "Keep my work" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save topic" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Version conflict",
    );
    expect(screen.getByLabelText("Topic description")).toHaveValue(
      "Keep my work",
    );
  });

  it("blocks a retry when a colleague adds a prerequisite after a code-only save fails", async () => {
    const onSaveTopic = vi.fn().mockResolvedValue({
      saveError: "Unable to save Topic.",
      reloadError: null,
      savedVersionId: null,
    });
    const props = {
      topicId: "t1",
      topicTitleById: new Map([["t2", "Prerequisite topic"]]),
      onSaveTopic,
      onReloadTopic: vi.fn().mockResolvedValue(null),
    };
    const { rerender } = render(<TopicEditor {...props} entries={topicEntries()} />);

    fireEvent.change(screen.getByLabelText("Topic code"), {
      target: { value: "T1-REVISED" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save topic" }));
    await screen.findByText("Unable to save Topic.");

    rerender(
      <TopicEditor {...props} entries={topicEntries({ prerequisiteTopicIds: ["t2"] })} />,
    );

    expect(
      screen.getByRole("region", { name: /saved topic changed while you were editing/i }),
    ).toBeInTheDocument();
    expect(screen.getByText("Review these differences before saving your draft again.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save topic" })).toBeDisabled();
  });

  it("does not require a choice when only the change summary differs", async () => {
    const onSaveTopic = vi.fn().mockResolvedValue({
      saveError: "Unable to save Topic.",
      reloadError: null,
      savedVersionId: null,
    });
    const props = {
      topicId: "t1",
      topicTitleById: new Map([["t2", "Prerequisite topic"]]),
      onSaveTopic,
      onReloadTopic: vi.fn().mockResolvedValue(null),
    };
    const { rerender } = render(<TopicEditor {...props} entries={topicEntries()} />);

    fireEvent.change(screen.getByLabelText("Topic change summary"), {
      target: { value: "My explanation" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save topic" }));
    await screen.findByText("Unable to save Topic.");
    rerender(
      <TopicEditor
        {...props}
        entries={topicEntries({ versionId: "v3", changeSummary: "Colleague explanation" })}
      />,
    );

    expect(screen.getByRole("button", { name: "Save topic" })).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Keep my draft" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/You chose to keep your draft/)).not.toBeInTheDocument();
  });

  it("hides the conflict banner when the draft has no differing fields", async () => {
    const props = {
      topicId: "t1",
      topicTitleById: new Map([["t2", "Prerequisite topic"]]),
      onSaveTopic: vi.fn(),
      onReloadTopic: vi.fn().mockResolvedValue(null),
    };
    const { rerender } = render(<TopicEditor {...props} entries={topicEntries()} />);

    rerender(<TopicEditor {...props} entries={topicEntries({ versionId: "v3" })} />);

    expect(
      screen.queryByRole("region", { name: /saved topic.*editing/i }),
    ).not.toBeInTheDocument();
  });

  it("requires a new choice and refocuses the heading after an approved conflict changes again", async () => {
    const onSaveTopic = vi.fn().mockResolvedValue({
      saveError: "Unable to save Topic.",
      reloadError: null,
      savedVersionId: null,
    });
    const props = {
      topicId: "t1",
      topicTitleById: new Map([["t2", "Prerequisite topic"]]),
      onSaveTopic,
      onReloadTopic: vi.fn().mockResolvedValue(null),
    };
    const { rerender } = render(<TopicEditor {...props} entries={topicEntries()} />);

    fireEvent.change(screen.getByLabelText("Topic title"), {
      target: { value: "My topic draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save topic" }));
    await screen.findByText("Unable to save Topic.");
    rerender(
      <TopicEditor {...props} entries={topicEntries({ prerequisiteTopicIds: ["t2"] })} />,
    );

    const heading = screen.getByRole("heading", {
      name: "The saved Topic changed while you were editing.",
    });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Keep my draft" }));
    expect(screen.getByRole("button", { name: "Save topic" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Save topic" }));
    await waitFor(() => expect(onSaveTopic).toHaveBeenCalledTimes(2));
    const saveButton = screen.getByRole("button", { name: "Save topic" });
    await waitFor(() => expect(saveButton).toBeEnabled());
    act(() => saveButton.focus());
    expect(saveButton).toHaveFocus();

    rerender(
      <TopicEditor
        {...props}
        entries={topicEntries({
          stableCode: "T1-COLLEAGUE",
          prerequisiteTopicIds: ["t2"],
        })}
      />,
    );

    const secondHeading = screen.getByRole("heading", {
      name: "The saved Topic changed while you were editing.",
    });
    await waitFor(() => expect(secondHeading).toHaveFocus());
    expect(screen.getByRole("button", { name: "Save topic" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Keep my draft" })).toBeInTheDocument();
  });

  it("keeps focus in the field while typing during a conflict", async () => {
    const props = {
      topicId: "t1",
      topicTitleById: new Map([["t2", "Prerequisite topic"]]),
      onSaveTopic: vi.fn().mockResolvedValue({
        saveError: "Unable to save Topic.",
        reloadError: null,
        savedVersionId: null,
      }),
      onReloadTopic: vi.fn().mockResolvedValue(null),
    };
    const { rerender } = render(<TopicEditor {...props} entries={topicEntries()} />);
    fireEvent.change(screen.getByLabelText("Topic title"), {
      target: { value: "Mine" },
    });
    fireEvent.change(screen.getByLabelText("Topic code"), {
      target: { value: "T1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save topic" }));
    await screen.findByText("Unable to save Topic.");
    rerender(
      <TopicEditor
        {...props}
        entries={topicEntries({ versionId: "v3", title: "Theirs" })}
      />,
    );
    expect(
      screen.getByRole("region", { name: /saved topic.*editing/i }),
    ).toBeInTheDocument();

    const title = screen.getByLabelText("Topic title");
    act(() => title.focus());
    fireEvent.change(title, { target: { value: "Theirs" } });
    expect(
      screen.queryByRole("region", { name: /saved topic.*editing/i }),
    ).not.toBeInTheDocument();
    expect(title).toHaveFocus();
    fireEvent.change(title, { target: { value: "Theirs!" } });
    expect(
      screen.getByRole("region", { name: /saved topic.*editing/i }),
    ).toBeInTheDocument();
    expect(title).toHaveFocus();

    fireEvent.change(title, { target: { value: "Theirs" } });
    rerender(
      <TopicEditor
        {...props}
        entries={topicEntries({
          versionId: "v4",
          title: "Theirs",
          changeSummary: "Colleague explanation",
        })}
      />,
    );
    const summary = screen.getByLabelText("Topic change summary");
    act(() => summary.focus());
    fireEvent.change(summary, { target: { value: "M" } });
    expect(
      screen.getByRole("region", { name: /saved topic.*editing/i }),
    ).toBeInTheDocument();
    expect(summary).toHaveFocus();
  });
});
