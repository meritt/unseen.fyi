export type Dict = {
  readonly landing: {
    readonly title: string;
    readonly tagline: string;
    readonly createButton: string;
    readonly signalEncrypted: string;
    readonly signalOneTime: string;
    readonly footerNote: string;
  };
  readonly chat: {
    readonly composerPlaceholder: string;
    readonly composerTooLong: string;
    readonly sendButton: string;
    readonly earlierRemoved: string;
    readonly newMessages: string;
    readonly system: {
      readonly waitingForPeer: string;
      readonly linkLabel: string;
      readonly copyLink: string;
      readonly sessionStarted: string;
      readonly peerDisconnected: string;
      readonly peerReconnected: string;
      readonly textsUndelivered: string;
      readonly sessionEnded: string;
      readonly modeDowngradedToRam: string;
      readonly modeUpgradedLocally: string;
      readonly peerModeUpgraded: string;
      readonly modeUpgradeInvited: string;
      readonly modeUpgradeInvitedAction: string;
      readonly modeUpgradeDismissedByUser: string;
      readonly modeUpgradeFailed: string;
      readonly sessionHardened: string;
    };
    readonly placeholder: {
      readonly connecting: string;
      readonly resuming: string;
      readonly handshaking: string;
      readonly upgradingLocal: string;
      readonly rekeying: string;
      readonly reconnecting: string;
      readonly reconnectingIn: string;
      readonly sessionEnding: string;
      readonly loadFailed: string;
    };
    readonly resumeLocked: {
      readonly title: string;
      readonly retry: string;
      readonly end: string;
    };
    readonly mode: {
      readonly statusPrf: string;
      readonly statusHardened: string;
    };
    readonly upgrade: {
      readonly button: string;
    };
    readonly fileTransfer: {
      readonly attachAria: string;
      readonly removeAttachment: string;
      readonly initializing: string;
      readonly busyAnotherTransfer: string;
      readonly accept: string;
      readonly decline: string;
      readonly cancel: string;
      readonly downloadAria: string;
      readonly cancelled: string;
      readonly failed: { readonly sender: string };
      readonly peerUnavailable: string;
      readonly unavailable: string;
      readonly sessionCapReached: string;
      readonly percent: string;
    };
  };
  readonly header: {
    readonly burn: string;
    readonly burnShort: string;
  };
  readonly panic: {
    readonly confirm: string;
  };
  readonly langToggle: {
    readonly label: string;
  };
  readonly themeToggle: {
    readonly label: string;
    readonly light: string;
    readonly system: string;
    readonly dark: string;
  };
  readonly errors: {
    readonly duplicateTab: string;
  };
};

export const en: Dict = {
  landing: {
    title: 'unseen',
    tagline: 'Private one-on-one chat that disappears.',
    createButton: 'Create a private room',
    signalEncrypted: 'End-to-end encrypted',
    signalOneTime: 'One-time private session',
    footerNote: 'No sign-ups. No data stored. Just you and one other person.',
  },
  chat: {
    composerPlaceholder: 'Type a message',
    composerTooLong: 'Message too long',
    sendButton: 'Send',
    earlierRemoved: 'Earlier messages removed',
    newMessages: '{count} new ↓',
    system: {
      waitingForPeer: 'Waiting for the other person to join by [link]',
      linkLabel: 'link',
      copyLink: 'Copy',
      sessionStarted: 'Session started. Messages disappear after this session.',
      peerDisconnected: 'The other person disconnected',
      peerReconnected: 'The other person is back',
      textsUndelivered: 'Your last messages were not delivered. Send them again.',
      sessionEnded: 'Session ended',
      modeDowngradedToRam: 'Continuing without a passkey — messages will be lost on refresh',
      modeUpgradedLocally: 'Your side of the session is now protected',
      peerModeUpgraded: 'The other person protected their side of the session',
      modeUpgradeInvited: 'The other person protected their side. [action].',
      modeUpgradeInvitedAction: 'Protect yours',
      modeUpgradeDismissedByUser: 'Protect-session prompt dismissed',
      modeUpgradeFailed: 'Could not protect the session. Stayed in current mode.',
      sessionHardened: 'Session strengthened',
    },
    placeholder: {
      connecting: 'Connecting…',
      resuming: 'Restoring session…',
      handshaking: 'Securing channel…',
      upgradingLocal: 'Setting up passkey…',
      rekeying: 'Strengthening session…',
      reconnecting: 'Reconnecting…',
      reconnectingIn: 'Reconnecting in {seconds} s…',
      sessionEnding: 'Session ending…',
      loadFailed: "Couldn't load the chat. Reload the page to try again.",
    },
    resumeLocked: {
      title: 'Session is locked. Confirm your passkey to continue.',
      retry: 'Confirm passkey',
      end: 'End session',
    },
    mode: {
      statusPrf: 'This tab survives reload',
      statusHardened: 'Session strengthened',
    },
    upgrade: {
      button: 'Protect session',
    },
    fileTransfer: {
      attachAria: 'Attach a file',
      removeAttachment: 'Remove attachment',
      initializing: 'Preparing…',
      busyAnotherTransfer: 'Another transfer in progress',
      accept: 'Accept',
      decline: 'Decline',
      cancel: 'Cancel',
      downloadAria: 'Download {name}',
      cancelled: 'Transfer cancelled',
      failed: {
        sender: 'Could not send file. Try again.',
      },
      peerUnavailable: 'The other person can’t receive files',
      unavailable: 'File no longer available',
      sessionCapReached: 'File transfer limit reached for this session',
      percent: '{percent}%',
    },
  },
  header: {
    burn: 'Burn session',
    burnShort: 'Burn',
  },
  panic: {
    confirm: 'Burn',
  },
  langToggle: {
    label: 'Language',
  },
  themeToggle: {
    label: 'Theme',
    light: 'Light',
    system: 'System',
    dark: 'Dark',
  },
  errors: {
    duplicateTab: 'This session is already open in another tab',
  },
};
