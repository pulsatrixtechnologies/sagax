export declare const DATA_FORMAT: number;
export declare const DATA_FORMAT_FILE: "data-format.json";
export declare function readDataFormat(dataDir: string): number | undefined;
export declare function dataFormatRefusal(dataDir: string): string | undefined;
export declare function stampDataFormat(
  dataDir: string,
  writeFileAtomic: (path: string, data: string, options: { mode: number }) => void,
): unknown;
