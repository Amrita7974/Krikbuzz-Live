export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  message?: string;
}

export interface ApiErrorResponse {
  success: false;
  message: string;
  code?: string;
  details?: Record<string, string[]>;
}

export function ok<T>(data: T, message?: string): ApiSuccessResponse<T> {
  return message ? { success: true, data, message } : { success: true, data };
}
