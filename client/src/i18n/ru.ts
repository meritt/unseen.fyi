import type { Dict } from './en.ts';

export const ru: Dict = {
  landing: {
    title: 'unseen',
    tagline: 'Приватный чат один на один, который исчезает.',
    createButton: 'Создать приватную комнату',
    signalEncrypted: 'Сквозное шифрование',
    signalOneTime: 'Одноразовая сессия',
    footerNote: 'Без регистрации. Ничего не хранится. Только вы и собеседник.',
  },
  chat: {
    composerPlaceholder: 'Напишите сообщение',
    composerTooLong: 'Слишком длинное сообщение',
    sendButton: 'Отправить',
    earlierRemoved: 'Старые сообщения удалены',
    newMessages: 'Новых: {count} ↓',
    system: {
      waitingForPeer: 'Ждём, пока собеседник присоединится по [link]',
      linkLabel: 'ссылке',
      copyLink: 'Скопировать',
      sessionStarted: 'Сессия начата. Сообщения исчезнут после её окончания.',
      peerDisconnected: 'Собеседник отключился',
      peerReconnected: 'Собеседник вернулся',
      textsUndelivered: 'Ваши последние сообщения не дошли. Отправьте их ещё раз.',
      sessionEnded: 'Сессия закончена',
      modeDowngradedToRam:
        'Продолжаем без ключа доступа — сообщения исчезнут при обновлении страницы',
      modeUpgradedLocally: 'Ваша сторона сессии защищена',
      peerModeUpgraded: 'Собеседник защитил сессию со своей стороны',
      modeUpgradeInvited: 'Собеседник защитил свою сторону. [action].',
      modeUpgradeInvitedAction: 'Защитите свою',
      modeUpgradeDismissedByUser: 'Защита сессии отклонена',
      modeUpgradeFailed: 'Не удалось защитить сессию. Режим не изменён.',
      sessionHardened: 'Сессия укреплена',
    },
    placeholder: {
      connecting: 'Соединение…',
      resuming: 'Восстанавливаем сессию…',
      handshaking: 'Шифруем канал…',
      upgradingLocal: 'Настройка ключа доступа…',
      rekeying: 'Укрепление сессии…',
      reconnecting: 'Переподключение…',
      reconnectingIn: 'Переподключение через {seconds} с…',
      sessionEnding: 'Сессия завершается…',
      loadFailed: 'Не удалось загрузить чат. Обновите страницу, чтобы попробовать снова.',
    },
    resumeLocked: {
      title: 'Сессия заблокирована. Подтвердите ключ доступа, чтобы продолжить.',
      retry: 'Подтвердить ключ доступа',
      end: 'Завершить сессию',
    },
    mode: {
      statusPrf: 'Эта вкладка переживёт обновление',
      statusHardened: 'Сессия укреплена',
    },
    upgrade: {
      button: 'Защитить сессию',
    },
    fileTransfer: {
      attachAria: 'Прикрепить файл',
      removeAttachment: 'Удалить вложение',
      initializing: 'Подготовка…',
      busyAnotherTransfer: 'Идёт другая передача',
      accept: 'Принять',
      decline: 'Отклонить',
      cancel: 'Отменить',
      downloadAria: 'Скачать {name}',
      cancelled: 'Передача отменена',
      failed: {
        sender: 'Не удалось отправить файл. Попробуйте снова.',
      },
      peerUnavailable: 'У собеседника файлы недоступны',
      unavailable: 'Файл больше недоступен',
      sessionCapReached: 'Лимит передачи файлов для сессии исчерпан',
      percent: '{percent}%',
    },
  },
  header: {
    burn: 'Уничтожить сессию',
    burnShort: 'Уничтожить',
  },
  panic: {
    confirm: 'Уничтожить',
  },
  langToggle: {
    label: 'Язык',
  },
  themeToggle: {
    label: 'Тема',
    light: 'Светлая',
    system: 'Как в системе',
    dark: 'Тёмная',
  },
  errors: {
    duplicateTab: 'Эта сессия уже открыта в другой вкладке',
  },
};
