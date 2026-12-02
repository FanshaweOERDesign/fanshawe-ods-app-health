let consoleErrors = [];

beforeEach(() => {
  consoleErrors = [];
  cy.on("window:before:load", (win) => {
    const original = win.console.error;
    win.console.error = (...args) => {
      consoleErrors.push(args.map(String).join(" "));
      original.apply(win.console, args);
    };
  });
});

afterEach(() => {
  expect(consoleErrors, "browser console errors").to.deep.equal([]);
});
