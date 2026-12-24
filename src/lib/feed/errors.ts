export interface FeedProblem {
  title: string;
  message: string;
}

export interface FeedFailure {
  status: number;
  error: FeedProblem;
}

function getProperty(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  return (value as Record<string, unknown>)[key];
}

export function getFeedFailure(reason: unknown): FeedFailure {
  const code = getProperty(reason, 'code');
  const message = getProperty(reason, 'message');
  const cause = getProperty(reason, 'cause');
  const causeCode = getProperty(cause, 'code');
  const errorMessage = typeof message === 'string' ? message.toLowerCase() : '';
  const errorCode = typeof code === 'string' ? code : typeof causeCode === 'string' ? causeCode : '';

  if (errorMessage.includes('supabase credentials missing')) {
    return {
      status: 503,
      error: {
        title: 'Feed service is not configured',
        message: 'The feed cannot connect to its database yet. Please contact the project administrator.',
      },
    };
  }

  if (errorCode === '42501') {
    return {
      status: 503,
      error: {
        title: 'Feed access needs attention',
        message: 'The feed service cannot read its records. Please contact the project administrator.',
      },
    };
  }

  if (['42703', '42P01', 'PGRST200', 'PGRST205'].includes(errorCode)) {
    return {
      status: 503,
      error: {
        title: 'Feed setup is incomplete',
        message: 'Some database pieces needed for the feed are unavailable. Please contact the project administrator.',
      },
    };
  }

  if (
    ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'PGRST003', '57014'].includes(errorCode) ||
    errorMessage.includes('fetch failed')
  ) {
    return {
      status: 503,
      error: {
        title: 'The feed is temporarily unreachable',
        message: 'We could not reach the feed database. Please try again in a moment.',
      },
    };
  }

  return {
    status: 500,
    error: {
      title: 'The feed could not be loaded',
      message: 'Something went wrong while loading updates. Please try again.',
    },
  };
}

export function getFeedResponseProblem(payload: unknown, status: number): FeedProblem {
  const error = getProperty(payload, 'error');
  const title = getProperty(error, 'title');
  const message = getProperty(error, 'message');

  if (typeof title === 'string' && typeof message === 'string') {
    return { title, message };
  }

  if (status === 400) {
    return {
      title: 'Check the feed filters',
      message: 'The requested page, page size, or category is not valid.',
    };
  }

  if (status === 401 || status === 403) {
    return {
      title: 'Feed access needs attention',
      message: 'The feed service is not allowed to read these records. Please contact the project administrator.',
    };
  }

  if (status === 502 || status === 503 || status === 504) {
    return {
      title: 'The feed is temporarily unavailable',
      message: 'We could not reach the feed service. Please try again in a moment.',
    };
  }

  return {
    title: 'The feed could not be loaded',
    message: 'The feed returned an unexpected response. Please try again.',
  };
}
