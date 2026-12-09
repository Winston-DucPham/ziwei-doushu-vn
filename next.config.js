/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(process.env.NEXT_STANDALONE === '1' && { output: 'standalone' }),
  transpilePackages: ['lunar-javascript'],
  outputFileTracingIncludes: {
    '/api/interpret': ['./README.md', './research/nishi-video-reading/康奈尔笔记/*/*.md', './research/nishi-video-reading/康奈尔笔记/*/图/命盘-*.json', './data/dataset-v4/*.jsonl.zst'],
  },
};

module.exports = nextConfig;
