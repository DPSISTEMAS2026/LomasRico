import { IsNotEmpty, IsString } from 'class-validator';

export class RenameCategoryDto {
    @IsString()
    @IsNotEmpty()
    oldCategory!: string;

    @IsString()
    @IsNotEmpty()
    newCategory!: string;
}
