/** Vite 静态资源导入（?url）的最小环境声明，不依赖 vite/client。 */
declare module '*?url' {
  const url: string;
  export default url;
}
