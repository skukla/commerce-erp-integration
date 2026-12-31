export async function readFirst(api, { refresh = true } = {}) {
  const [status, settingsPage, activity] = await Promise.all([
    api.status(),
    api.settings(undefined, { refresh }),
    Promise.all([api.history(false), api.scheduled()]).then(
      ([history, scheduled]) => ({
        history: history.entries ?? [],
        runs: scheduled.scheduled ?? [],
      }),
      (error) => ({ error, history: [], runs: [] }),
    ),
  ]);
  return {
    initial: {
      history: activity.history,
      runs: activity.runs,
      settingsPage,
      status,
    },
    trouble: activity.error
      ? `Activity could not be read: ${activity.error.message}`
      : null,
  };
}
