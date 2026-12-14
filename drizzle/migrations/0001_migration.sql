insert into public.ads (platform, embed_id, company, description, hashtags) values
('tiktok','7442534979365604615','Canva','Automatic video captions are here in Canva.', '{canva,madewithcanva}'),
('tiktok','7451999033801018670','OpenAI','Change the style of any video with Sora presets.', '{openai,sora}'),
('tiktok','7567190367091576119','Notion','AI Meeting Notes — effortless note-taking.', '{notion,ai}'),
('tiktok','7466225397340933419','Notion','Make your face at faces.notion.com', '{notionfaces,notion}')
on conflict do nothing;