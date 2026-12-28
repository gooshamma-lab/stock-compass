import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** 로컬에서도 /api/quotes 가 배포본과 같은 코드로 동작하게 한다. */
const localApi = (): Plugin => ({
  name: 'local-api',
  configureServer(server) {
    server.middlewares.use('/api/quotes', async (req, res) => {
      const { GET } = await server.ssrLoadModule('/api/quotes.ts');
      const r: Response = await GET(new Request(new URL(req.originalUrl ?? '/', 'http://localhost')));
      res.statusCode = r.status;
      r.headers.forEach((v, k) => res.setHeader(k, v));
      res.end(await r.text());
    });
  },
});

export default defineConfig({
  base: './',
  // DATA_PUBLIC 을 주면 다른 폴더의 data/ 를 쓴다 (화면 개발용).
  publicDir: process.env.DATA_PUBLIC ?? 'public',
  // 미리보기용으로 글꼴 조각 90여 개 대신 한 파일을 쓴다.
  resolve: process.env.ONE_FONT ? { alias: { 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css': 'pretendard/dist/web/variable/pretendardvariable.css' } } : {},
  plugins: [react(), localApi()],
});
