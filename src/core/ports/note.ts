// core/ports/note —— 只读笔记端口（规范 §3.2 NoteReader）
export interface Note {
  path: string;
  content: string;
}

export interface NoteReader {
  /** 只读；不存在返回 null；不得修改任何文件 */
  read(path: string, signal?: AbortSignal): Promise<Note | null>;
  /** 列出文件夹下全部 Markdown 的相对路径 */
  list(folder: string, signal?: AbortSignal): Promise<string[]>;
  searchByPathPrefix(prefix: string, signal?: AbortSignal): Promise<string[]>;
  /** 文件修改时间（毫秒）；不存在返回 null。索引失效判断用（C-009） */
  mtime?(path: string, signal?: AbortSignal): Promise<number | null>;
}
