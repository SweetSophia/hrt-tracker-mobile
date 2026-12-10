import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import Doodle from '../src/components/Doodle';
import { Route } from '../src/domain/types';

it.each(Object.values(Route))('draws visible geometry for the %s route', route => {
    const markup = renderToStaticMarkup(createElement(Doodle, { name: route }));
    expect(markup).toMatch(/<(path|circle|rect)\b/);
});
