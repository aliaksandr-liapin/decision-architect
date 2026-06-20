import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DecisionForm } from "./DecisionForm";
import type { Question } from "../types";

describe("DecisionForm", () => {
  it("submits a correctly-shaped question", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<DecisionForm onSubmit={onSubmit} />);

    await user.clear(screen.getByLabelText(/budget/i));
    await user.type(screen.getByLabelText(/budget/i), "30000");
    await user.type(screen.getByLabelText(/major/i), "Computer Science");
    await user.type(screen.getByLabelText(/state/i), "CA");
    await user.selectOptions(
      screen.getByLabelText(/admission realism/i),
      "match",
    );
    await user.type(
      screen.getByLabelText(/school ids/i),
      "110635, 110680 ,",
    );

    await user.click(screen.getByRole("button", { name: /submit/i }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const question = onSubmit.mock.calls[0][0] as Question;
    expect(question).toEqual({
      studentProfile: {
        budgetUsd: 30000,
        intendedMajor: "Computer Science",
        stateResidence: "CA",
        admissionRealism: "match",
      },
      candidateSchoolIds: ["110635", "110680"],
    });
    expect(typeof question.studentProfile.budgetUsd).toBe("number");
  });

  it("does not submit when the candidate school list is empty", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<DecisionForm onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText(/major/i), "History");
    await user.click(screen.getByRole("button", { name: /submit/i }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(
      screen.getByText(/at least one candidate school/i),
    ).toBeInTheDocument();
  });
});
