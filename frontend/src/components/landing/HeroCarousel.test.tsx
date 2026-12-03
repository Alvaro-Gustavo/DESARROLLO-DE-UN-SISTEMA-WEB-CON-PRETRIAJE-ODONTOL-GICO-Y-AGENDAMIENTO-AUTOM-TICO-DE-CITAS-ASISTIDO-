import { fireEvent, render, screen, within } from '@testing-library/react';

import { heroSlides } from '@/config/heroSlides';

import { HeroCarousel } from './HeroCarousel';

describe('HeroCarousel', () => {
  it('avanza y retrocede sin perder el foco del control', () => {
    render(<HeroCarousel slides={heroSlides} />);
    const siguiente = screen.getByRole('button', { name: 'Servicio siguiente' });
    siguiente.focus();

    fireEvent.click(siguiente);

    expect(screen.getByRole('heading', { name: 'Ortodoncia' })).toBeVisible();
    expect(siguiente).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Servicio 2 de 3');
    expect(screen.getByRole('link', { name: 'Ver servicio: Ortodoncia' }))
      .toHaveAttribute('href', '/servicios/ortodoncia');

    fireEvent.keyDown(siguiente, { key: 'ArrowLeft' });
    expect(screen.getByRole('heading', { name: 'Odontología general' })).toBeVisible();
  });

  it('selecciona el servicio de la URL y prepara los controles sin JavaScript', () => {
    render(<HeroCarousel slides={heroSlides} servicioInicial="estetica-dental" />);

    const carrusel = screen.getByRole('region', { name: 'Servicios de Duodent' });
    expect(within(carrusel).getByRole('heading', { name: 'Estética dental' })).toBeVisible();

    expect(within(carrusel).getByRole('link', { name: 'Ver servicio: Estética dental' }))
      .toHaveAttribute('href', '/servicios/estetica-dental');
    expect(within(carrusel).getByRole('link', { name: 'Ver servicio: Odontología general' }))
      .toHaveAttribute('href', '/servicios/odontologia-general');

    const siguiente = within(carrusel).getByRole('button', { name: 'Servicio siguiente' });
    expect(siguiente).toHaveAttribute('name', 'servicio');
    expect(siguiente).toHaveAttribute('value', 'odontologia-general');

    fireEvent.click(siguiente);
    expect(within(carrusel).getByRole('heading', { name: 'Odontología general' })).toBeVisible();
  });
});
