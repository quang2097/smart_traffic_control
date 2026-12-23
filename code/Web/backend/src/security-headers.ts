import helmet from 'helmet';

export const browserSecurityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      // Imported maps are decoded from a local Blob before being sent to Native.
      imgSrc: ["'self'", 'data:', 'blob:'],
    },
  },
});
