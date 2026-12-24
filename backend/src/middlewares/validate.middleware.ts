import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";

interface RequestSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

export function validateRequest(schemas: RequestSchemas) {
  return (req: Request, res: Response, next: NextFunction): void => {
    try {
      if (schemas.body) {
        req.body = schemas.body.parse(req.body);
      }
      // Express 5 exposes req.query as a read-only getter returning a fresh object,
      // so store coerced query/params values on res.locals instead of mutating req.query.
      if (schemas.query) {
        res.locals.validatedQuery = schemas.query.parse(req.query) as Record<
          string,
          unknown
        >;
      }
      if (schemas.params) {
        res.locals.validatedParams = schemas.params.parse(req.params) as Record<
          string,
          unknown
        >;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}
