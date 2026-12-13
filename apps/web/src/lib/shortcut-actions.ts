type FocusIssuesSearch = () => void;

let focusIssuesSearch: FocusIssuesSearch | null = null;

export function registerFocusIssuesSearch(handler: FocusIssuesSearch | null) {
  focusIssuesSearch = handler;
}

export function runFocusIssuesSearch() {
  focusIssuesSearch?.();
}