import type { ErrorCode } from "@/lib/api/error-codes";

export interface Copy {
  home: {
    title: string;
    description: string;
  };
  errors: Record<ErrorCode, string>;
}
