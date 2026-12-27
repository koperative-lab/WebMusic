import {defineCollection} from 'astro:content';
import {glob} from 'astro/loaders';
import {z} from 'astro/zod';
import {docId} from './site/navigation';

export const collections = {
  docs: defineCollection({
    loader: glob({base: './src/content/docs', pattern: '**/*.{md,mdx}', generateId: ({entry}) => docId(entry)}),
    schema: z.object({
      title: z.string(),
      description: z.string().optional(),
    }).strict(),
  }),
};
