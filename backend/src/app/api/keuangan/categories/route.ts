import { voucherCategories } from '@/server/finance/voucher-categories';
import { reservedCategory, legacyRequestCategory } from '@/server/finance/posted-ledger';
import type { Prisma } from '@prisma/client';
﻿import { NextRequest, NextResponse } from 'next/server';
import { nanoid } from 'nanoid';
import { requirePermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';

// GET - List categories
export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('keuangan.view');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type'); // INCOME, EXPENSE, or all

    const where: Prisma.transactionCategoryWhereInput = {
      isActive: true,
      name: { not: legacyRequestCategory },
    };

    if (type && type !== 'all') {
      where.type = type as 'INCOME' | 'EXPENSE';
    }

    const categories = await prisma.transactionCategory.findMany({
      where,
      orderBy: {
        name: 'asc',
      },
      include: {
        _count: {
          select: {
            transactions: true,
          },
        },
      },
    });

    return NextResponse.json({
      success: true,
      categories,
    });
  } catch (error) {
    console.error('Get categories error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to fetch categories' },
      { status: 500 }
    );
  }
}

// POST - Create category
export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('keuangan.create');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const body = await request.json();
    const { name, type, description } = body;

    if (voucherCategories.some(c=>c.name===name)) return NextResponse.json({error:'اسم محجوز لمحاسبة الكروت.'}, {status:409});
    if (reservedCategory(name)) return NextResponse.json({ success: false, error: 'هذه الفئة محجوزة لطلبات الشحن السابقة.' }, { status: 409 });
    if (!name || !type) {
      return NextResponse.json(
        { success: false, error: 'Name and type are required' },
        { status: 400 }
      );
    }

    const existing = await prisma.transactionCategory.findUnique({
      where: { name },
    });

    if (existing) {
      return NextResponse.json(
        { success: false, error: 'Category name already exists' },
        { status: 400 }
      );
    }

    const category = await prisma.transactionCategory.create({
      data: {
        id: nanoid(),
        name,
        type,
        description: description || null,
      },
    });

    return NextResponse.json({
      success: true,
      message: 'Category created successfully',
      category,
    });
  } catch (error) {
    console.error('Create category error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to create category' },
      { status: 500 }
    );
  }
}

// PUT - Update category
export async function PUT(request: NextRequest) {
  const authCheck = await requirePermission('keuangan.edit');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const body = await request.json();
    const { id, name, type, description, isActive } = body;

    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Category ID required' },
        { status: 400 }
      );
    }

    if (typeof id !== 'string' || voucherCategories.some(c=>c.id===id || c.name===name))
      return NextResponse.json({error:'فئة محاسبة الكروت محمية.'}, {status:409});
    if (reservedCategory(name) || (name != null && typeof name !== 'string')) {
      return NextResponse.json({ success: false, error: 'اسم الفئة غير متاح.' }, { status: 409 });
    }
    if (await prisma.transactionCategory.findFirst({ where: { id, name: legacyRequestCategory } })) {
      return NextResponse.json({ success: false, error: 'فئة طلبات الشحن السابقة محمية.' }, { status: 409 });
    }
    const category = await prisma.transactionCategory.update({
      where: { id, NOT: { name: legacyRequestCategory } },
      data: {
        ...(name && { name }),
        ...(type && { type }),
        ...(description !== undefined && { description }),
        ...(isActive !== undefined && { isActive }),
      },
    });

    return NextResponse.json({
      success: true,
      message: 'Category updated successfully',
      category,
    });
  } catch (error) {
    console.error('Update category error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to update category' },
      { status: 500 }
    );
  }
}

// DELETE - Delete category
export async function DELETE(request: NextRequest) {
  const authCheck = await requirePermission('keuangan.delete');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json(
        { success: false, error: 'Category ID required' },
        { status: 400 }
      );
    }

    if (voucherCategories.some(c=>c.id===id)) return NextResponse.json({error:'فئة محاسبة الكروت محمية.'}, {status:409});
    const transactionCount = await prisma.transaction.count({
      where: { categoryId: id },
    });

    if (transactionCount > 0) {
      return NextResponse.json(
        { success: false, error: 'Cannot delete category with existing transactions' },
        { status: 400 }
      );
    }

    await prisma.transactionCategory.delete({
      where: { id },
    });

    return NextResponse.json({
      success: true,
      message: 'Category deleted successfully',
    });
  } catch (error) {
    console.error('Delete category error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to delete category' },
      { status: 500 }
    );
  }
}
