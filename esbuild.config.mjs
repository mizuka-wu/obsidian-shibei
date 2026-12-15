// esbuild 打包：单文件 main.js，运行时依赖全部进 bundle（规范 §2.3）
import esbuild from 'esbuild';
import process from 'process';
import builtins from 'builtin-modules';

const banner = `/* shibei 插件 —— 由 esbuild 自动生成，请勿直接编辑 main.js */`;

const prod = process.argv[2] === 'production';

const ctx = await esbuild.context({
  banner: { js: banner },
  entryPoints: ['src/main.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'es2020',
  external: ['obsidian', 'electron', '@codemirror/view', '@codemirror/state', ...builtins],
  logLevel: 'warning',
  sourcemap: prod ? false : 'inline',
  treeShaking: true,
  outfile: 'main.js',
});

if (prod) {
  await ctx.rebuild();
  await ctx.dispose();
} else {
  await ctx.watch();
  console.log('[shibei] esbuild watching...');
}
